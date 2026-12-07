import assert from 'node:assert/strict';
import test from 'node:test';
import { compressRuns } from '../plugin/lz4.js';

// Test decoder: reads generic LZ4 offsets, including overlapping copies.
function decode(block) {
  let position = 0;
  const output = [];
  function readLength(field) {
    let length = field;
    if (field === 15) {
      let extension;
      do {
        assert.ok(position < block.length);
        extension = block[position++];
        length += extension;
      } while (extension === 255);
    }
    return length;
  }
  while (position < block.length) {
    const token = block[position++];
    const literals = readLength(token >>> 4);
    assert.ok(position + literals <= block.length);
    for (let i = 0; i < literals; i++) output.push(block[position++]);
    if (position === block.length) break;
    assert.ok(position + 2 < block.length);
    const offset = block[position++] + 256 * block[position++];
    assert.ok(offset > 0 && offset <= output.length);
    const matched = 4 + readLength(token & 15);
    for (let i = 0; i < matched; i++) output.push(output[output.length - offset]);
  }
  return Uint8Array.from(output);
}

test('LZ4 block round trips short, incompressible and full GRAY_4 images', () => {
  const screen = new Uint8Array(536 * 288 / 2);
  screen.fill(0x33, 9200, 9468);
  screen.fill(0xff, 25070, 25200);
  for (const data of [new Uint8Array(0), Uint8Array.of(1, 2, 1), new Uint8Array(13),
    Uint8Array.from({ length: 270 }, (_, index) => index % 251), screen]) {
    const compressed = compressRuns(data);
    assert.deepEqual(decode(compressed), data);
    assert.ok(compressed.length <= 81_887);
  }
  assert.ok(compressRuns(screen).length < 500);
});
