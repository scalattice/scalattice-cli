import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeJpeg } from './imageJpeg.js';

/**
 * Load PNG or JPEG and render for terminal UIs.
 * Protocols: kitty | iterm | sixel | cells (truecolor half-blocks).
 */

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function sniffImageFormat(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  return null;
}

export function loadImageFile(filePath) {
  return decodeImage(fs.readFileSync(filePath));
}

export function decodeImage(buf) {
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const format = sniffImageFormat(raw);
  if (format === 'png') return { ...decodePng(raw), format, bytes: raw };
  if (format === 'jpg') return { ...decodeJpeg(raw), format, bytes: raw };
  throw new Error('Unsupported image (need PNG or JPEG)');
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

function applyPngFilter(ft, row, prev, bpp) {
  const out = Buffer.alloc(row.length);
  for (let i = 0; i < row.length; i += 1) {
    const x = row[i];
    const a = i >= bpp ? out[i - bpp] : 0;
    const b = prev ? prev[i] : 0;
    const c = i >= bpp && prev ? prev[i - bpp] : 0;
    if (ft === 0) out[i] = x;
    else if (ft === 1) out[i] = (x + a) & 255;
    else if (ft === 2) out[i] = (x + b) & 255;
    else if (ft === 3) out[i] = (x + ((a + b) >> 1)) & 255;
    else if (ft === 4) out[i] = (x + paeth(a, b, c)) & 255;
    else out[i] = x;
  }
  return out;
}

/** Decode PNG (8-bit grey / RGB / RGBA, non-interlaced) → RGBA. */
export function decodePng(buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (!data.subarray(0, 8).equals(PNG_SIG)) throw new Error('Not a PNG');
  let w = 0;
  let h = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idat = [];
  for (let i = 8; i + 8 <= data.length; ) {
    const len = data.readUInt32BE(i);
    const type = data.toString('binary', i + 4, i + 8);
    const chunk = data.subarray(i + 8, i + 8 + len);
    i += 12 + len;
    if (type === 'IHDR') {
      w = chunk.readUInt32BE(0);
      h = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      if (bitDepth !== 8) throw new Error('PNG bit depth must be 8');
      if (chunk[10] !== 0 || chunk[11] !== 0 || chunk[12] !== 0) {
        throw new Error('PNG must be non-interlaced');
      }
    } else if (type === 'IDAT') idat.push(chunk);
    else if (type === 'IEND') break;
  }
  if (!w || !h) throw new Error('PNG missing IHDR');
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) throw new Error(`Unsupported PNG color type ${colorType}`);
  const bpp = channels;
  const stride = w * bpp;
  const rgba = Buffer.alloc(w * h * 4);
  let prev = null;
  let off = 0;
  for (let y = 0; y < h; y += 1) {
    const ft = inflated[off];
    off += 1;
    const row = applyPngFilter(ft, inflated.subarray(off, off + stride), prev, bpp);
    off += stride;
    prev = row;
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const s = x * bpp;
      if (colorType === 0) {
        const g = row[s];
        rgba[o] = g;
        rgba[o + 1] = g;
        rgba[o + 2] = g;
        rgba[o + 3] = 255;
      } else if (colorType === 2) {
        rgba[o] = row[s];
        rgba[o + 1] = row[s + 1];
        rgba[o + 2] = row[s + 2];
        rgba[o + 3] = 255;
      } else if (colorType === 4) {
        const g = row[s];
        rgba[o] = g;
        rgba[o + 1] = g;
        rgba[o + 2] = g;
        rgba[o + 3] = row[s + 1];
      } else {
        rgba[o] = row[s];
        rgba[o + 1] = row[s + 1];
        rgba[o + 2] = row[s + 2];
        rgba[o + 3] = row[s + 3];
      }
    }
  }
  return { width: w, height: h, rgba };
}

export { decodeJpeg };

function clampByte(n) {
  return Math.max(0, Math.min(255, n | 0));
}

export function sampleArea(rgba, width, height, x0, y0, x1, y1) {
  const xa = Math.max(0, Math.min(width, x0));
  const xb = Math.max(0, Math.min(width, x1));
  const ya = Math.max(0, Math.min(height, y0));
  const yb = Math.max(0, Math.min(height, y1));
  if (xb <= xa || yb <= ya) return { r: 0, g: 0, b: 0, a: 0 };
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let n = 0;
  const xStart = Math.floor(xa);
  const xEnd = Math.ceil(xb);
  const yStart = Math.floor(ya);
  const yEnd = Math.ceil(yb);
  for (let y = yStart; y < yEnd; y += 1) {
    for (let x = xStart; x < xEnd; x += 1) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const o = (y * width + x) * 4;
      const aa = rgba[o + 3] / 255;
      r += rgba[o] * aa;
      g += rgba[o + 1] * aa;
      b += rgba[o + 2] * aa;
      a += aa;
      n += 1;
    }
  }
  if (!n || a < 0.001) return { r: 0, g: 0, b: 0, a: 0 };
  return { r: r / a, g: g / a, b: b / a, a: a / n };
}

function composite(pixel, bg) {
  const a = pixel.a;
  if (a <= 0) return { r: bg.r, g: bg.g, b: bg.b, a: 0 };
  return {
    r: pixel.r * a + bg.r * (1 - a),
    g: pixel.g * a + bg.g * (1 - a),
    b: pixel.b * a + bg.b * (1 - a),
    a,
  };
}

function ansiFg(r, g, b) {
  return `\x1b[38;2;${clampByte(r)};${clampByte(g)};${clampByte(b)}m`;
}

function ansiBg(r, g, b) {
  return `\x1b[48;2;${clampByte(r)};${clampByte(g)};${clampByte(b)}m`;
}

/**
 * Truecolor half-block render (1×2 samples/cell). Prefer renderBraille for marks.
 */
export function renderHalfBlocks(
  image,
  { cols = 10, rows = 5, color = true, bg = { r: 30, g: 30, b: 30 } } = {},
) {
  const { width, height, rgba } = image;
  const lines = [];
  const reset = color ? '\x1b[0m' : '';
  for (let row = 0; row < rows; row += 1) {
    let line = '';
    for (let col = 0; col < cols; col += 1) {
      const x0 = (col / cols) * width;
      const x1 = ((col + 1) / cols) * width;
      const yTop0 = ((row * 2) / (rows * 2)) * height;
      const yTop1 = ((row * 2 + 1) / (rows * 2)) * height;
      const yBot0 = yTop1;
      const yBot1 = ((row * 2 + 2) / (rows * 2)) * height;
      const top = composite(sampleArea(rgba, width, height, x0, yTop0, x1, yTop1), bg);
      const bot = composite(sampleArea(rgba, width, height, x0, yBot0, x1, yBot1), bg);
      if (top.a < 0.08 && bot.a < 0.08) {
        line += ' ';
        continue;
      }
      if (!color) {
        if (top.a >= 0.45 && bot.a >= 0.45) line += '█';
        else if (top.a >= 0.45) line += '▀';
        else if (bot.a >= 0.45) line += '▄';
        else line += ' ';
        continue;
      }
      if (top.a < 0.08) line += `${ansiFg(bot.r, bot.g, bot.b)}▄${reset}`;
      else if (bot.a < 0.08) line += `${ansiFg(top.r, top.g, top.b)}▀${reset}`;
      else line += `${ansiFg(top.r, top.g, top.b)}${ansiBg(bot.r, bot.g, bot.b)}▀${reset}`;
    }
    lines.push(line);
  }
  return lines;
}

/** Braille bit layout: rows 0–3 × cols 0–1 inside one cell. */
const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

function scaleAlphaGrid(image, gw, gh, { blur = true } = {}) {
  const { width, height, rgba } = image;
  // 4× supersample. Blur softens photo/curve stair-steps; skip it for the
  // geometric mark so the three bottom-right slice gaps stay open.
  const ss = 4;
  const sw = gw * ss;
  const sh = gh * ss;
  const fine = new Float64Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const p = sampleArea(
        rgba,
        width,
        height,
        (x / sw) * width,
        (y / sh) * height,
        ((x + 1) / sw) * width,
        ((y + 1) / sh) * height,
      );
      fine[y * sw + x] = Math.min(1, p.a * 1.04);
    }
  }
  let src = fine;
  if (blur) {
    const blurred = new Float64Array(sw * sh);
    const blurR = 2;
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        let s = 0;
        let wsum = 0;
        for (let dy = -blurR; dy <= blurR; dy += 1) {
          for (let dx = -blurR; dx <= blurR; dx += 1) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= sw || yy >= sh) continue;
            const w = 1 / (1 + dx * dx + dy * dy);
            s += fine[yy * sw + xx] * w;
            wsum += w;
          }
        }
        blurred[y * sw + x] = s / wsum;
      }
    }
    src = blurred;
  }
  const grid = new Float64Array(gw * gh);
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      let s = 0;
      for (let oy = 0; oy < ss; oy += 1) {
        for (let ox = 0; ox < ss; ox += 1) {
          s += src[(y * ss + oy) * sw + (x * ss + ox)];
        }
      }
      grid[y * gw + x] = s / (ss * ss);
    }
  }
  return grid;
}

function floydSteinbergBinary(grid, gw, gh, threshold) {
  const work = Float64Array.from(grid);
  const out = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const i = y * gw + x;
      const old = work[i];
      const neu = old >= threshold ? 1 : 0;
      out[i] = neu;
      const err = old - neu;
      if (x + 1 < gw) work[i + 1] += (err * 7) / 16;
      if (y + 1 < gh) {
        if (x > 0) work[i + gw - 1] += (err * 3) / 16;
        work[i + gw] += (err * 5) / 16;
        if (x + 1 < gw) work[i + gw + 1] += (err * 1) / 16;
      }
    }
  }
  return out;
}

/**
 * High-density braille render (2×4 dots/cell). Best “sharp logo” path for
 * Cursor / VS Code / terminals without Kitty/iTerm/Sixel.
 */
export function renderBraille(
  image,
  {
    cols = 22,
    rows = 11,
    color = true,
    threshold = 0.34,
    dither = true,
    blur = true,
    fg = { r: 245, g: 245, b: 245 },
  } = {},
) {
  const gw = cols * 2;
  const gh = rows * 4;
  const alpha = scaleAlphaGrid(image, gw, gh, { blur });
  const bits = dither ? floydSteinbergBinary(alpha, gw, gh, threshold) : null;
  const lines = [];
  const paint = color ? ansiFg(fg.r, fg.g, fg.b) : '';
  const reset = color ? '\x1b[0m' : '';
  for (let row = 0; row < rows; row += 1) {
    let line = '';
    let run = '';
    const flush = () => {
      if (!run) return;
      line += color ? `${paint}${run}${reset}` : run;
      run = '';
    };
    for (let col = 0; col < cols; col += 1) {
      let v = 0x2800;
      for (let dy = 0; dy < 4; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const i = (row * 4 + dy) * gw + (col * 2 + dx);
          const on = bits ? bits[i] : alpha[i] >= threshold ? 1 : 0;
          if (on) v |= BRAILLE_BITS[dy][dx];
        }
      }
      if (v === 0x2800) {
        flush();
        line += ' ';
      } else {
        run += String.fromCharCode(v);
      }
    }
    flush();
    lines.push(line);
  }
  return lines;
}

function imageLooksMonochrome(image, { sample = 48 } = {}) {
  const { width, height, rgba } = image;
  let colored = 0;
  let opaque = 0;
  const stepX = Math.max(1, Math.floor(width / sample));
  const stepY = Math.max(1, Math.floor(height / sample));
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const o = (y * width + x) * 4;
      if (rgba[o + 3] < 32) continue;
      opaque += 1;
      const dr = Math.abs(rgba[o] - rgba[o + 1]);
      const dg = Math.abs(rgba[o + 1] - rgba[o + 2]);
      if (dr > 18 || dg > 18) colored += 1;
    }
  }
  return opaque > 0 && colored / opaque < 0.08;
}

function kittyPlace(bytes, { cols, rows, format, id = 7701 } = {}) {
  const f = format === 'jpg' ? 25 : 100;
  const b64 = bytes.toString('base64');
  const size = 4096;
  const head = `a=T,f=${f},t=d,C=1,c=${cols},r=${rows},i=${id},q=2`;
  if (b64.length <= size) return `\x1b_G${head};${b64}\x1b\\`;
  const parts = [];
  for (let i = 0; i < b64.length; i += size) {
    const chunk = b64.slice(i, i + size);
    const more = i + size < b64.length ? 1 : 0;
    if (i === 0) parts.push(`\x1b_G${head},m=${more};${chunk}\x1b\\`);
    else parts.push(`\x1b_Gm=${more};${chunk}\x1b\\`);
  }
  return parts.join('');
}

function itermPlace(bytes, { cols, rows, name = 'image' } = {}) {
  const b64 = bytes.toString('base64');
  return `\x1b]1337;File=inline=1;width=${cols};height=${rows};preserveAspectRatio=1;doNotMoveCursor=1;name=${name}:${b64}\x07`;
}

/** Encode RGBA into sixel sized to cols×rows cells. */
export function encodeSixel(image, { cols = 10, rows = 5 } = {}) {
  const tw = Math.max(1, cols * 10);
  const th = Math.max(1, rows * 20);
  const scaled = Buffer.alloc(tw * th * 4);
  for (let y = 0; y < th; y += 1) {
    for (let x = 0; x < tw; x += 1) {
      const p = sampleArea(
        image.rgba,
        image.width,
        image.height,
        (x / tw) * image.width,
        (y / th) * image.height,
        ((x + 1) / tw) * image.width,
        ((y + 1) / th) * image.height,
      );
      const o = (y * tw + x) * 4;
      scaled[o] = clampByte(p.r);
      scaled[o + 1] = clampByte(p.g);
      scaled[o + 2] = clampByte(p.b);
      scaled[o + 3] = clampByte(p.a * 255);
    }
  }
  const palette = [];
  const keyIndex = new Map();
  const idxMap = Buffer.alloc(tw * th);
  for (let i = 0; i < tw * th; i += 1) {
    const o = i * 4;
    if (scaled[o + 3] < 16) {
      idxMap[i] = 255;
      continue;
    }
    const r = scaled[o] >> 5;
    const g = scaled[o + 1] >> 5;
    const b = scaled[o + 2] >> 5;
    const key = (r << 6) | (g << 3) | b;
    let idx = keyIndex.get(key);
    if (idx === undefined) {
      idx = palette.length >= 255 ? 0 : palette.length;
      if (palette.length < 255) {
        palette.push({
          r: Math.round((r * 255) / 7),
          g: Math.round((g * 255) / 7),
          b: Math.round((b * 255) / 7),
        });
        keyIndex.set(key, idx);
      }
    }
    idxMap[i] = idx;
  }
  let out = `\x1b[?80h\x1bP0;0;0q"1;1;${tw};${th}`;
  for (let i = 0; i < palette.length; i += 1) {
    const p = palette[i];
    out += `#${i};2;${Math.round((p.r * 100) / 255)};${Math.round((p.g * 100) / 255)};${Math.round((p.b * 100) / 255)}`;
  }
  for (let y = 0; y < th; y += 6) {
    for (let pi = 0; pi < palette.length; pi += 1) {
      out += `#${pi}`;
      let x = 0;
      while (x < tw) {
        let six = 0;
        for (let bit = 0; bit < 6; bit += 1) {
          const yy = y + bit;
          if (yy < th && idxMap[yy * tw + x] === pi) six |= 1 << bit;
        }
        let run = 1;
        while (x + run < tw) {
          let six2 = 0;
          for (let bit = 0; bit < 6; bit += 1) {
            const yy = y + bit;
            if (yy < th && idxMap[yy * tw + (x + run)] === pi) six2 |= 1 << bit;
          }
          if (six2 !== six) break;
          run += 1;
        }
        const ch = String.fromCharCode(63 + six);
        out += run > 3 ? `!${run}${ch}` : ch.repeat(run);
        x += run;
      }
      out += '$';
    }
    out += '-';
  }
  return `${out}\x1b\\`;
}

export function detectImageProtocol() {
  const force = process.env.SCALATTICE_BRACKET_LOGO;
  if (force === 'cells' || force === 'kitty' || force === 'iterm' || force === 'sixel') return force;
  if (process.env.KITTY_WINDOW_ID) return 'kitty';
  if (process.env.GHOSTTY_RESOURCES_DIR || process.env.TERM === 'xterm-ghostty') return 'kitty';
  const termProgram = String(process.env.TERM_PROGRAM || '');
  if (/^WezTerm$/i.test(termProgram)) return 'kitty';
  if (String(process.env.TERM_FEATURES || '').includes('kitty')) return 'kitty';
  if (termProgram === 'iTerm.app' || process.env.LC_TERMINAL === 'iTerm2') return 'iterm';
  if (process.env.WT_SESSION || /\bsixel\b/i.test(process.env.TERM || '')) return 'sixel';
  // Cursor / VS Code / xterm.js — no graphics protocol. Use truecolor cells.
  return 'cells';
}

/**
 * Render any PNG/JPEG into terminal lines occupying cols×rows cells.
 * Cell styles: braille (sharp marks), half (photos), auto (mono→braille).
 * @returns {{ lines: string[], width: number, protocol: string }}
 */
export function renderImage(
  imageOrPath,
  { cols = 22, rows = 11, color = true, bg, protocol, style = 'auto', threshold, dither, blur, fg } = {},
) {
  const image =
    typeof imageOrPath === 'string'
      ? loadImageFile(imageOrPath)
      : imageOrPath?.rgba
        ? imageOrPath
        : decodeImage(imageOrPath);
  const proto = protocol || detectImageProtocol();
  const spacer = ' '.repeat(cols);

  if (proto === 'kitty' && image.bytes) {
    const place = kittyPlace(image.bytes, { cols, rows, format: image.format });
    return {
      lines: [`${place}${spacer}`, ...Array.from({ length: rows - 1 }, () => spacer)],
      width: cols,
      protocol: 'kitty',
    };
  }
  if (proto === 'iterm' && image.bytes) {
    const place = itermPlace(image.bytes, { cols, rows, name: `img.${image.format || 'png'}` });
    return {
      lines: [`${place}${spacer}`, ...Array.from({ length: rows - 1 }, () => spacer)],
      width: cols,
      protocol: 'iterm',
    };
  }
  if (proto === 'sixel') {
    return {
      lines: [encodeSixel(image, { cols, rows }), ...Array.from({ length: Math.max(0, rows - 1) }, () => spacer)],
      width: cols,
      protocol: 'sixel',
    };
  }

  let cellStyle = style;
  if (cellStyle === 'auto') cellStyle = imageLooksMonochrome(image) ? 'braille' : 'half';
  if (cellStyle === 'braille') {
    return {
      lines: renderBraille(image, { cols, rows, color, threshold, dither, blur, fg }),
      width: cols,
      protocol: 'cells',
    };
  }
  return {
    lines: renderHalfBlocks(image, { cols, rows, color, bg }),
    width: cols,
    protocol: 'cells',
  };
}
