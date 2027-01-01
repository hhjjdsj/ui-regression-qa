/**
 * Small dependency-free PNG helpers for viewport screenshot comparison.
 *
 * Supports non-interlaced 8-bit PNGs with color types 0, 2, 3, 4, and 6.
 * It is intentionally not a general-purpose image library: it decodes what
 * Chromium screenshots produce, compares RGBA pixels, and can encode a diff.
 */
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, checksum]);
}

/**
 * Decode an 8-bit non-interlaced PNG into RGBA pixels.
 * @param {Buffer} buffer
 * @returns {{ width: number, height: number, rgba: Buffer }}
 */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error('Not a PNG file.');
  }

  let offset = 8;
  let header = null;
  let palette = null;
  let transparency = null;
  const idat = [];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    offset += 4;
    if (offset + 4 + length + 4 > buffer.length) throw new Error('Truncated PNG chunk.');
    const type = buffer.toString('ascii', offset, offset + 4);
    offset += 4;
    const data = buffer.subarray(offset, offset + length);
    offset += length;
    offset += 4; // CRC

    if (type === 'IHDR') {
      if (length !== 13) throw new Error('Invalid PNG IHDR.');
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === 'PLTE') {
      palette = Buffer.from(data);
    } else if (type === 'tRNS') {
      transparency = Buffer.from(data);
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (!header) throw new Error('PNG has no IHDR chunk.');
  if (!header.width || !header.height) throw new Error('PNG has zero dimensions.');
  if (header.bitDepth !== 8) throw new Error(`Unsupported PNG bit depth: ${header.bitDepth}.`);
  if (header.compression !== 0 || header.filter !== 0) throw new Error('Unsupported PNG compression or filter method.');
  if (header.interlace !== 0) throw new Error('Interlaced PNGs are not supported.');
  if (![0, 2, 3, 4, 6].includes(header.colorType)) throw new Error(`Unsupported PNG color type: ${header.colorType}.`);
  if (header.colorType === 3 && !palette) throw new Error('Indexed PNG has no palette.');
  if (!idat.length) throw new Error('PNG has no IDAT data.');

  const channels = header.colorType === 0 ? 1
    : header.colorType === 2 ? 3
      : header.colorType === 3 ? 1
        : header.colorType === 4 ? 2 : 4;
  const stride = header.width * channels;
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const expected = header.height * (stride + 1);
  if (inflated.length !== expected) throw new Error('PNG image data has an unexpected size.');

  const raw = Buffer.alloc(header.height * stride);
  let source = 0;
  for (let y = 0; y < header.height; y += 1) {
    const filter = inflated[source];
    source += 1;
    const row = y * stride;
    const previous = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = inflated[source];
      source += 1;
      const left = x >= channels ? raw[row + x - channels] : 0;
      const up = y > 0 ? raw[previous + x] : 0;
      const upLeft = y > 0 && x >= channels ? raw[previous + x - channels] : 0;
      let decoded;
      if (filter === 0) decoded = value;
      else if (filter === 1) decoded = value + left;
      else if (filter === 2) decoded = value + up;
      else if (filter === 3) decoded = value + ((left + up) >> 1);
      else if (filter === 4) decoded = value + paeth(left, up, upLeft);
      else throw new Error(`Unsupported PNG scanline filter: ${filter}.`);
      raw[row + x] = decoded & 255;
    }
  }

  const pixelCount = header.width * header.height;
  const rgba = Buffer.allocUnsafe(pixelCount * 4);
  if (header.colorType === 6) {
    raw.copy(rgba);
  } else if (header.colorType === 2) {
    for (let i = 0; i < pixelCount; i += 1) {
      rgba[i * 4] = raw[i * 3];
      rgba[i * 4 + 1] = raw[i * 3 + 1];
      rgba[i * 4 + 2] = raw[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
  } else if (header.colorType === 0) {
    for (let i = 0; i < pixelCount; i += 1) {
      const gray = raw[i];
      rgba[i * 4] = gray;
      rgba[i * 4 + 1] = gray;
      rgba[i * 4 + 2] = gray;
      rgba[i * 4 + 3] = 255;
    }
  } else if (header.colorType === 4) {
    for (let i = 0; i < pixelCount; i += 1) {
      const gray = raw[i * 2];
      rgba[i * 4] = gray;
      rgba[i * 4 + 1] = gray;
      rgba[i * 4 + 2] = gray;
      rgba[i * 4 + 3] = raw[i * 2 + 1];
    }
  } else {
    for (let i = 0; i < pixelCount; i += 1) {
      const index = raw[i];
      if (index * 3 + 2 >= palette.length) throw new Error('PNG palette index is out of range.');
      rgba[i * 4] = palette[index * 3];
      rgba[i * 4 + 1] = palette[index * 3 + 1];
      rgba[i * 4 + 2] = palette[index * 3 + 2];
      rgba[i * 4 + 3] = transparency && index < transparency.length ? transparency[index] : 255;
    }
  }

  return { width: header.width, height: header.height, rgba };
}

/**
 * Encode an RGBA buffer as an 8-bit PNG.
 * @param {number} width
 * @param {number} height
 * @param {Buffer} rgba
 * @returns {Buffer}
 */
export function encodePng(width, height, rgba) {
  const stride = width * 4;
  if (rgba.length !== stride * height) throw new Error('RGBA data has an unexpected size.');
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Compare two PNG buffers. Masks are viewport rectangles in pixels; a 1px
 * margin around each mask is included so antialiased edges do not become noise.
 *
 * @param {Buffer} baselineBuffer
 * @param {Buffer} currentBuffer
 * @param {{ threshold?: number, colorThreshold?: number, masks?: Array<{x:number,y:number,width:number,height:number}>, makeDiff?: boolean }} [options]
 */
export function comparePngs(baselineBuffer, currentBuffer, options = {}) {
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 0.001;
  const colorThreshold = Number.isFinite(options.colorThreshold) ? options.colorThreshold : 16;
  const masks = Array.isArray(options.masks) ? options.masks : [];
  const baseline = decodePng(baselineBuffer);
  const current = decodePng(currentBuffer);

  if (baseline.width !== current.width || baseline.height !== current.height) {
    return {
      width: baseline.width,
      height: baseline.height,
      currentWidth: current.width,
      currentHeight: current.height,
      dimensionMismatch: true,
      comparedPixels: 0,
      maskedPixels: 0,
      diffPixels: 0,
      diffRatio: 0,
      passed: false,
      threshold,
      colorThreshold,
    };
  }

  const { width, height } = baseline;
  const total = width * height;
  const mask = new Uint8Array(total);
  let maskedPixels = 0;
  for (const rect of masks) {
    if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) continue;
    const x1 = Math.max(0, Math.floor(rect.x) - 1);
    const y1 = Math.max(0, Math.floor(rect.y) - 1);
    const x2 = Math.min(width, Math.ceil(rect.x + Number(rect.width || 0)) + 1);
    const y2 = Math.min(height, Math.ceil(rect.y + Number(rect.height || 0)) + 1);
    if (x2 <= x1 || y2 <= y1) continue;
    for (let y = y1; y < y2; y += 1) {
      let index = y * width + x1;
      for (let x = x1; x < x2; x += 1, index += 1) {
        if (!mask[index]) {
          mask[index] = 1;
          maskedPixels += 1;
        }
      }
    }
  }

  let comparedPixels = 0;
  let diffPixels = 0;
  const baselineRgba = baseline.rgba;
  const currentRgba = current.rgba;
  for (let i = 0; i < total; i += 1) {
    if (mask[i]) continue;
    comparedPixels += 1;
    const p = i * 4;
    const delta = Math.max(
      Math.abs(baselineRgba[p] - currentRgba[p]),
      Math.abs(baselineRgba[p + 1] - currentRgba[p + 1]),
      Math.abs(baselineRgba[p + 2] - currentRgba[p + 2]),
      Math.abs(baselineRgba[p + 3] - currentRgba[p + 3]),
    );
    if (delta > colorThreshold) diffPixels += 1;
  }

  const diffRatio = comparedPixels > 0 ? diffPixels / comparedPixels : 0;
  const passed = comparedPixels > 0 && diffRatio <= threshold;
  const result = {
    width,
    height,
    dimensionMismatch: false,
    comparedPixels,
    maskedPixels,
    diffPixels,
    diffRatio,
    passed,
    threshold,
    colorThreshold,
  };

  if (options.makeDiff && !passed) {
    const diff = Buffer.allocUnsafe(total * 4);
    for (let i = 0; i < total; i += 1) {
      const p = i * 4;
      if (mask[i]) {
        diff[p] = 30;
        diff[p + 1] = 40;
        diff[p + 2] = 60;
        diff[p + 3] = 255;
        continue;
      }
      const delta = Math.max(
        Math.abs(baselineRgba[p] - currentRgba[p]),
        Math.abs(baselineRgba[p + 1] - currentRgba[p + 1]),
        Math.abs(baselineRgba[p + 2] - currentRgba[p + 2]),
        Math.abs(baselineRgba[p + 3] - currentRgba[p + 3]),
      );
      if (delta > colorThreshold) {
        diff[p] = 255;
        diff[p + 1] = 0;
        diff[p + 2] = 0;
        diff[p + 3] = 255;
      } else {
        const gray = Math.round((0.299 * currentRgba[p] + 0.587 * currentRgba[p + 1] + 0.114 * currentRgba[p + 2]) * 0.35 + 20);
        diff[p] = gray;
        diff[p + 1] = gray;
        diff[p + 2] = gray;
        diff[p + 3] = 255;
      }
    }
    result.diffPng = encodePng(width, height, diff);
  }

  return result;
}
