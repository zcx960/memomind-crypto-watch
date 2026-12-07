// LZ4 block writer specialized for flat-color runs in packed grayscale bitmaps.
// Matches use offset 1; each run repeats the previous byte. See lz4_Block_format.md.
export function compressRuns(bytes) {
  const block = [];
  let literalStart = 0;

  function lengthExtension(length) {
    if (length < 15) return;
    let extra = length - 15;
    while (extra >= 255) {
      block.push(255);
      extra -= 255;
    }
    block.push(extra);
  }

  function sequence(literalEnd, matchBytes = 0) {
    const literals = literalEnd - literalStart;
    const matchField = matchBytes ? matchBytes - 4 : 0;
    block.push(16 * Math.min(literals, 15) + Math.min(matchField, 15));
    lengthExtension(literals);
    for (const byte of bytes.subarray(literalStart, literalEnd)) block.push(byte);
    if (matchBytes) {
      block.push(1, 0);
      lengthExtension(matchField);
    }
    literalStart = literalEnd + matchBytes;
  }

  // The format requires a final literal-only sequence and 5 trailing literals.
  for (let cursor = 1; cursor <= bytes.length - 12;) {
    const byte = bytes[cursor - 1];
    let end = cursor;
    while (end < bytes.length - 5 && bytes[end] === byte) end += 1;
    if (end - cursor >= 4) sequence(cursor, end - cursor);
    cursor = Math.max(end, cursor + 1);
  }
  sequence(bytes.length);
  return Uint8Array.from(block);
}
