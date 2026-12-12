/**
 * Minimal baseline (SOF0) JPEG → RGBA decoder. No progressive / CMYK / 12-bit.
 * Enough for logo/photo previews in the TUI when Kitty/iTerm aren't available.
 */

const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];

function buildHuffman(lengths, values) {
  const minCode = new Int32Array(17).fill(-1);
  const maxCode = new Int32Array(17).fill(-1);
  const valPtr = new Int32Array(17).fill(-1);
  const vals = values;
  let code = 0;
  let k = 0;
  for (let i = 1; i <= 16; i += 1) {
    if (lengths[i - 1]) {
      valPtr[i] = k;
      minCode[i] = code;
      maxCode[i] = code + lengths[i - 1] - 1;
      k += lengths[i - 1];
      code = maxCode[i] + 1;
    }
    code <<= 1;
  }
  return { minCode, maxCode, valPtr, vals };
}

function makeBitReader(data, start) {
  let i = start;
  let v = 0;
  let n = 0;
  const nextByte = () => {
    let b = data[i++];
    if (b === 0xff) {
      while (data[i] === 0xff) i += 1;
      if (data[i] !== 0x00) throw new Error('JPEG unexpected marker in entropy');
      i += 1;
    }
    return b;
  };
  const bit = () => {
    if (n === 0) {
      v = nextByte();
      n = 8;
    }
    n -= 1;
    return (v >> n) & 1;
  };
  const bits = (len) => {
    let x = 0;
    for (let k = 0; k < len; k += 1) x = (x << 1) | bit();
    return x;
  };
  const huff = (table) => {
    let code = 0;
    for (let len = 1; len <= 16; len += 1) {
      code = (code << 1) | bit();
      if (table.minCode[len] < 0) continue;
      if (code <= table.maxCode[len]) {
        return table.vals[table.valPtr[len] + (code - table.minCode[len])];
      }
    }
    throw new Error('JPEG huffman fail');
  };
  const receiveExtend = (t) => {
    if (t === 0) return 0;
    const v = bits(t);
    const vt = 1 << (t - 1);
    return v < vt ? v - ((1 << t) - 1) : v;
  };
  return { huff, receiveExtend, pos: () => i };
}

function idct(block) {
  const out = new Float64Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      let s = 0;
      for (let v = 0; v < 8; v += 1) {
        for (let u = 0; u < 8; u += 1) {
          const cu = u === 0 ? Math.SQRT1_2 : 1;
          const cv = v === 0 ? Math.SQRT1_2 : 1;
          s +=
            cu *
            cv *
            block[v * 8 + u] *
            Math.cos(((2 * x + 1) * u * Math.PI) / 16) *
            Math.cos(((2 * y + 1) * v * Math.PI) / 16);
        }
      }
      out[y * 8 + x] = s / 4 + 128;
    }
  }
  return out;
}

export function decodeJpeg(buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error('Not a JPEG');

  let i = 2;
  let width = 0;
  let height = 0;
  const quant = {};
  const huffTables = {};
  let components = [];
  let scan = [];
  let entropyStart = -1;

  const readMarker = () => {
    while (i < data.length && data[i] !== 0xff) i += 1;
    while (i < data.length && data[i] === 0xff) i += 1;
    return data[i++];
  };

  while (i < data.length) {
    const marker = readMarker();
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0x00) continue;
    const len = data.readUInt16BE(i);
    const seg = data.subarray(i + 2, i + len);
    i += len;

    if (marker === 0xc0) {
      height = seg.readUInt16BE(1);
      width = seg.readUInt16BE(3);
      const n = seg[5];
      components = [];
      for (let c = 0; c < n; c += 1) {
        components.push({
          id: seg[6 + c * 3],
          h: seg[7 + c * 3] >> 4,
          v: seg[7 + c * 3] & 15,
          tq: seg[8 + c * 3],
        });
      }
    } else if (marker === 0xdb) {
      let p = 0;
      while (p < seg.length) {
        const pq = seg[p] >> 4;
        const id = seg[p] & 15;
        p += 1;
        const table = new Int32Array(64);
        for (let k = 0; k < 64; k += 1) {
          table[ZIGZAG[k]] = pq ? seg.readUInt16BE(p) : seg[p];
          p += pq ? 2 : 1;
        }
        quant[id] = table;
      }
    } else if (marker === 0xc4) {
      let p = 0;
      while (p < seg.length) {
        const tc = seg[p] >> 4;
        const th = seg[p] & 15;
        p += 1;
        const lengths = [...seg.subarray(p, p + 16)];
        p += 16;
        const n = lengths.reduce((a, b) => a + b, 0);
        const values = [...seg.subarray(p, p + n)];
        p += n;
        huffTables[(tc << 4) | th] = buildHuffman(lengths, values);
      }
    } else if (marker === 0xda) {
      const n = seg[0];
      scan = [];
      for (let c = 0; c < n; c += 1) {
        scan.push({
          id: seg[1 + c * 2],
          td: seg[2 + c * 2] >> 4,
          ta: seg[2 + c * 2] & 15,
        });
      }
      entropyStart = i;
      break;
    }
  }

  if (!width || !height || !components.length || entropyStart < 0) {
    throw new Error('JPEG frame incomplete');
  }
  if (components.some((c) => c.h > 2 || c.v > 2)) {
    throw new Error('JPEG sampling factor >2 not supported');
  }

  const maxH = Math.max(...components.map((c) => c.h));
  const maxV = Math.max(...components.map((c) => c.v));
  const mcuW = 8 * maxH;
  const mcuH = 8 * maxV;
  const mcusX = Math.ceil(width / mcuW);
  const mcusY = Math.ceil(height / mcuH);

  const planes = components.map((c) => {
    const pw = Math.ceil((Math.ceil(width * c.h) / maxH) / 8) * 8;
    const ph = Math.ceil((Math.ceil(height * c.v) / maxV) / 8) * 8;
    return { ...c, pw, ph, samples: new Float64Array(pw * ph) };
  });

  const br = makeBitReader(data, entropyStart);
  const dcPred = components.map(() => 0);

  const decodeBlock = (ci, qt, dcH, acH) => {
    const zz = new Float64Array(64);
    const t = br.huff(dcH);
    dcPred[ci] += br.receiveExtend(t);
    zz[0] = dcPred[ci] * qt[0];
    let k = 1;
    while (k < 64) {
      const rs = br.huff(acH);
      const s = rs & 15;
      const r = rs >> 4;
      if (s === 0) {
        if (r === 15) k += 16;
        else break;
      } else {
        k += r;
        zz[ZIGZAG[k]] = br.receiveExtend(s) * qt[ZIGZAG[k]];
        k += 1;
      }
    }
    return idct(zz);
  };

  for (let my = 0; my < mcusY; my += 1) {
    for (let mx = 0; mx < mcusX; mx += 1) {
      for (let ci = 0; ci < planes.length; ci += 1) {
        const plane = planes[ci];
        const sc = scan.find((s) => s.id === plane.id) || scan[ci];
        const qt = quant[plane.tq];
        const dcH = huffTables[sc.td];
        const acH = huffTables[0x10 | sc.ta];
        if (!qt || !dcH || !acH) throw new Error('JPEG missing tables');
        for (let vy = 0; vy < plane.v; vy += 1) {
          for (let hx = 0; hx < plane.h; hx += 1) {
            const block = decodeBlock(ci, qt, dcH, acH);
            const bx = mx * plane.h * 8 + hx * 8;
            const by = my * plane.v * 8 + vy * 8;
            for (let y = 0; y < 8; y += 1) {
              for (let x = 0; x < 8; x += 1) {
                if (bx + x < plane.pw && by + y < plane.ph) {
                  plane.samples[(by + y) * plane.pw + (bx + x)] = block[y * 8 + x];
                }
              }
            }
          }
        }
      }
    }
  }

  const yP = planes[0];
  const cbP = planes.length > 1 ? planes[1] : null;
  const crP = planes.length > 2 ? planes[2] : null;
  const rgba = Buffer.alloc(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const Y = yP.samples[y * yP.pw + x];
      let r;
      let g;
      let b;
      if (!cbP || !crP) {
        r = g = b = Y;
      } else {
        const cx = Math.min(cbP.pw - 1, Math.floor((x * cbP.h) / maxH));
        const cy = Math.min(cbP.ph - 1, Math.floor((y * cbP.v) / maxV));
        const Cb = cbP.samples[cy * cbP.pw + cx];
        const Cr = crP.samples[cy * crP.pw + cx];
        r = Y + 1.402 * (Cr - 128);
        g = Y - 0.344136 * (Cb - 128) - 0.714136 * (Cr - 128);
        b = Y + 1.772 * (Cb - 128);
      }
      const o = (y * width + x) * 4;
      rgba[o] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      rgba[o + 3] = 255;
    }
  }
  return { width, height, rgba };
}
