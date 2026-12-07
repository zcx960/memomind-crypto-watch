import { compressRuns } from './lz4.js';

const rect = { x: 32, y: 31, width: 536, height: 288 };
const stride = rect.width / 2;
const labels = { waiting: 'CONNECTING', offline: 'OFFLINE', live: 'LIVE', polling: 'POLLING', stale: 'STALE', paused: 'PAUSED' };

export function createHud(display) {
  const canvas = document.createElement('canvas');
  canvas.width = rect.width;
  canvas.height = rect.height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  let generation = 0;
  let sentKey;
  let sentPixels;
  let pageOpen = false;
  let busy = false;

  function text(value, x, y, size, shade, { right = false, mono = false, weight = 600, maxWidth } = {}) {
    ctx.font = weight + ' ' + size + 'px ' + (mono ? 'Menlo, monospace' : 'system-ui, sans-serif');
    ctx.textBaseline = 'middle';
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillStyle = 'rgb(' + [shade, shade, shade].join(',') + ')';
    ctx.fillText(value, x, y, maxWidth ?? (right ? x : rect.width - x));
  }

  function line(y) {
    ctx.fillStyle = '#333';
    ctx.fillRect(0, y, rect.width, 1);
  }

  function draw(view, updated) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, rect.width, rect.height);
    text('CRYPTO WATCH', 0, 14, 25, 255, { weight: 700 });
    text(labels[view.state], rect.width, 14, 18, 221, { right: true, mono: true });
    line(36);
    text('ASSET', 0, 54, 17, 170);
    text('LAST / ' + view.quote, 350, 54, 17, 170, { right: true });
    text('24H CHANGE', rect.width, 54, 17, 170, { right: true });

    view.rows.forEach((quote, index) => {
      const y = 86 + index * 47;
      const fresh = quote.fresh && view.state !== 'paused';
      text(quote.symbol, 0, y, 27, fresh ? 255 : 153, { weight: 700, maxWidth: 167 });
      text(quote.price, 350, y, 29, fresh ? 255 : 153, { right: true, mono: true, maxWidth: 165 });
      text(quote.change, rect.width, y, 24, fresh ? 221 : 153, { right: true, mono: true, maxWidth: 169 });
      line(y + 23);
    });
    text('BINANCE SPOT', 0, 273, 17, 170);
    if (updated) text('LAST ' + updated, rect.width, 273, 17, 187, { right: true, mono: true });

    const rgba = ctx.getImageData(0, 0, rect.width, rect.height).data;
    const packed = new Uint8Array(stride * rect.height);
    for (let i = 0; i < packed.length; i += 1) {
      packed[i] = (Math.round(rgba[i * 8] / 17) << 4) | Math.round(rgba[i * 8 + 4] / 17);
    }
    return packed;
  }

  function reset() {
    generation += 1;
    pageOpen = false;
    sentKey = undefined;
    sentPixels = undefined;
  }

  return {
    reset,
    async present(view, time) {
      if (busy) return false;
      const key = JSON.stringify([view.quote, view.state, time, view.rows]);
      if (key === sentKey) return false;
      const currentGeneration = generation;
      busy = true;
      try {
        if (!pageOpen) {
          await display.createPage();
          if (currentGeneration !== generation) return false;
          pageOpen = true;
        }
        const pixels = draw(view, time);
        const update = changedRegion(pixels, sentPixels);
        if (!update) {
          sentKey = key;
          return false;
        }
        const { bytes, ...region } = update;
        try {
          await display.updateImageLz4({ ...region, decodedSize: bytes.length, dataBase64: base64(compressRuns(bytes)) });
        } catch (error) {
          if (currentGeneration !== generation) return false;
          if (!['METHOD_NOT_FOUND', 'CAPABILITY_UNAVAILABLE', 'NOT_SUPPORTED'].includes(error.code)) throw error;
          await display.updateImage({ ...region, dataBase64: base64(bytes) });
        }
        if (currentGeneration !== generation) return false;
        sentKey = key;
        sentPixels = pixels;
        return true;
      } catch (error) {
        if (currentGeneration !== generation) return false;
        reset();
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}

// Update only the changed area, keeping each transfer aligned to GRAY_4 byte pairs.
function changedRegion(pixels, previous) {
  if (!previous) return { ...rect, stride, bytes: pixels };
  let left = stride;
  let right = -1;
  let top = rect.height;
  let bottom = -1;
  for (let y = 0; y < rect.height; y += 1) {
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      if (pixels[row + x] === previous[row + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (right < 0) return null;
  const rowBytes = right - left + 1;
  const height = bottom - top + 1;
  const bytes = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const start = (y + top) * stride + left;
    bytes.set(pixels.subarray(start, start + rowBytes), y * rowBytes);
  }
  return { x: rect.x + left * 2, y: rect.y + top, width: rowBytes * 2, height, stride: rowBytes, bytes };
}

function base64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}
