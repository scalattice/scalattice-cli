import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ACCENT, BOLD, RESET } from './theme.js';
import { decodeImage, detectImageProtocol, loadImageFile, renderImage } from './image.js';

const LOGO_URL = 'https://scalattice.com/resources/logos/scalattice/logo-light-noword.svg';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOGO_FILE = path.join(HERE, '..', '..', 'media', 'logo-light-noword.svg');
const LOGO_PNG = path.join(HERE, '..', '..', 'media', 'logo-mark.png');

/**
 * Default mark size. Braille is 2×4 dots/cell and terminal cells are taller than
 * wide, so rows stay under cols/2 or the seal looks stretched vertically.
 */
export const LOGO_COLS = 17;
export const LOGO_ROWS = 7;
/** Wide terminals used 24×10; keep that width/height so the mark stays square. */
const LOGO_ASPECT = 24 / 10;

/** Size the mark to a row count so its base can sit on the same line as the text. */
export function logoSizeForRows(rows = LOGO_ROWS) {
  const r = Math.max(4, Math.round(Number(rows) || LOGO_ROWS));
  return { cols: Math.max(10, Math.round(r * LOGO_ASPECT)), rows: r };
}

/** Pick a mark size that stays sharp without starving the banner text. */
export function logoSizeForWidth(columns = 120) {
  return logoSizeForRows(LOGO_ROWS);
}

/** Crop transparent padding so braille dots go to the mark, not empty margin. */
export function cropOpaque(image, pad = 2) {
  const { width, height, rgba } = image;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] <= 16) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return image;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad);
  maxY = Math.min(height - 1, maxY + pad);
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const si = ((minY + y) * width + (minX + x)) * 4;
      const di = (y * w + x) * 4;
      out[di] = rgba[si];
      out[di + 1] = rgba[si + 1];
      out[di + 2] = rgba[si + 2];
      out[di + 3] = rgba[si + 3];
    }
  }
  return { ...image, width: w, height: h, rgba: out, bytes: undefined };
}

function parsePath(d) {
  const tokens = String(d).match(/[MmCcSsLlHhVvZz]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [];
  const subpaths = [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  let current = [];
  const num = () => Number(tokens[i++]);
  const startSub = () => {
    if (current.length) subpaths.push(current);
    current = [];
  };
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z]$/.test(t)) {
      cmd = t;
      i += 1;
    }
    const rel = cmd === cmd.toLowerCase();
    const c = cmd.toUpperCase();
    if (c === 'Z') {
      current.push({ x1: cx, y1: cy, x2: sx, y2: sy });
      cx = sx;
      cy = sy;
      continue;
    }
    if (c === 'M') {
      startSub();
      const x = rel ? cx + num() : num();
      const y = rel ? cy + num() : num();
      cx = sx = x;
      cy = sy = y;
      cmd = rel ? 'l' : 'L';
      continue;
    }
    if (c === 'L') {
      const x = rel ? cx + num() : num();
      const y = rel ? cy + num() : num();
      current.push({ x1: cx, y1: cy, x2: x, y2: y });
      cx = x;
      cy = y;
      continue;
    }
    if (c === 'H') {
      const x = rel ? cx + num() : num();
      current.push({ x1: cx, y1: cy, x2: x, y2: cy });
      cx = x;
      continue;
    }
    if (c === 'V') {
      const y = rel ? cy + num() : num();
      current.push({ x1: cx, y1: cy, x2: cx, y2: y });
      cy = y;
      continue;
    }
    if (c === 'C') {
      const x1 = rel ? cx + num() : num();
      const y1 = rel ? cy + num() : num();
      const x2 = rel ? cx + num() : num();
      const y2 = rel ? cy + num() : num();
      const x = rel ? cx + num() : num();
      const y = rel ? cy + num() : num();
      flattenCubic(current, cx, cy, x1, y1, x2, y2, x, y);
      cx = x;
      cy = y;
      continue;
    }
    i += 1;
  }
  startSub();
  return subpaths.flat();
}

function flattenCubic(edges, x0, y0, x1, y1, x2, y2, x3, y3, steps = 14) {
  let px = x0;
  let py = y0;
  for (let s = 1; s <= steps; s += 1) {
    const t = s / steps;
    const u = 1 - t;
    const x = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
    const y = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
    edges.push({ x1: px, y1: py, x2: x, y2: y });
    px = x;
    py = y;
  }
}

function bounds(edges) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const e of edges) {
    minX = Math.min(minX, e.x1, e.x2);
    minY = Math.min(minY, e.y1, e.y2);
    maxX = Math.max(maxX, e.x1, e.x2);
    maxY = Math.max(maxY, e.y1, e.y2);
  }
  return { minX, minY, maxX, maxY };
}

/** Coverage raster (0–255 alpha) with optional supersampling for soft edges. */
function rasterizeCoverage(edges, width, height, ss = 4, box) {
  const b = box || bounds(edges);
  const pad = 0.08;
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) || 1;
  const extra = span * pad;
  const originX = (b.minX + b.maxX) / 2 - span / 2 - extra;
  const originY = (b.minY + b.maxY) / 2 - span / 2 - extra;
  const scale = (span + extra * 2) / Math.max(width, height);
  const sw = width * ss;
  const sh = height * ss;
  const fine = Array.from({ length: sh }, () => Array(sw).fill(false));
  for (let y = 0; y < sh; y += 1) {
    const gy = originY + (y + 0.5) * (scale / ss);
    const xs = [];
    for (const e of edges) {
      const y1 = e.y1;
      const y2 = e.y2;
      if ((y1 > gy && y2 > gy) || (y1 < gy && y2 < gy) || y1 === y2) continue;
      const t = (gy - y1) / (y2 - y1);
      xs.push(e.x1 + t * (e.x2 - e.x1));
    }
    xs.sort((a, c) => a - c);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.floor((xs[i] - originX) / (scale / ss));
      const x1 = Math.floor((xs[i + 1] - originX) / (scale / ss));
      for (let x = Math.max(0, x0); x <= Math.min(sw - 1, x1); x += 1) fine[y][x] = true;
    }
  }
  const grid = Array.from({ length: height }, () => Array(width).fill(0));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let hit = 0;
      for (let oy = 0; oy < ss; oy += 1) {
        for (let ox = 0; ox < ss; ox += 1) {
          if (fine[y * ss + oy][x * ss + ox]) hit += 1;
        }
      }
      grid[y][x] = Math.round((255 * hit) / (ss * ss));
    }
  }
  return grid;
}

function pathsFromSvg(svg) {
  return [...String(svg).matchAll(/<path\b[^>]*\sd="([^"]+)"/gi)].map((m) => m[1]).filter(Boolean);
}

function pathFromSvg(svg) {
  return pathsFromSvg(svg)[0] || '';
}

function unionCoverage(grids) {
  const h = grids[0]?.length || 0;
  const w = grids[0]?.[0]?.length || 0;
  const out = Array.from({ length: h }, () => Array(w).fill(0));
  for (const grid of grids) {
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) out[y][x] = Math.max(out[y][x], grid[y][x] | 0);
    }
  }
  return out;
}

export function loadLogoSvg() {
  try {
    return fs.readFileSync(LOGO_FILE, 'utf8');
  } catch {
    return '';
  }
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typ = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typ, data])));
  return Buffer.concat([len, typ, data, crc]);
}

/** Encode alpha coverage grid as white-on-transparent PNG. */
export function encodePngFromCoverage(grid) {
  const h = grid.length;
  const w = grid[0]?.length || 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x += 1) {
      const o = row + 1 + x * 4;
      const a = grid[y][x] | 0;
      raw[o] = 245;
      raw[o + 1] = 245;
      raw[o + 2] = 245;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** @deprecated boolean grids — prefer encodePngFromCoverage. */
export function encodePngFromGrid(grid) {
  return encodePngFromCoverage(grid.map((row) => row.map((v) => (v ? 255 : 0))));
}

function buildLogoPng() {
  const svg = loadLogoSvg();
  const edgeSets = pathsFromSvg(svg)
    .map((d) => parsePath(d))
    .filter((edges) => edges.length);
  if (!edgeSets.length) return null;
  const box = bounds(edgeSets.flat());
  const grids = edgeSets.map((edges) => rasterizeCoverage(edges, 256, 256, 4, box));
  return encodePngFromCoverage(unionCoverage(grids));
}

function logoPngBytes() {
  try {
    if (fs.existsSync(LOGO_PNG)) return fs.readFileSync(LOGO_PNG);
  } catch {
    /* fall through */
  }
  return buildLogoPng();
}

const LOGO_WHITE = { r: 245, g: 245, b: 245 };
const LOGO_SUNNY = { r: 247, g: 75, b: 1 };
/** Idle white → sunny → white cycle. */
export const LOGO_PULSE_MS = 2400;
/** Faster cycle while waiting on a turn / agent work. */
export const LOGO_PULSE_BUSY_MS = 900;

/** Smooth pulse between near-white and sunny orange. `now` is ms; or pass phase via now/period. */
export function logoPulseFg(now = Date.now(), periodMs = LOGO_PULSE_MS) {
  const period = Math.max(1, Number(periodMs) || LOGO_PULSE_MS);
  const t = (((Number(now) || 0) % period) + period) % period / period;
  return logoPulseFgFromPhase(t);
}

/** `phase` in [0, 1) — 0 and 1 are white, 0.5 is full sunny. */
export function logoPulseFgFromPhase(phase = 0) {
  const t = ((Number(phase) || 0) % 1 + 1) % 1;
  const u = 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
  return {
    r: Math.round(LOGO_WHITE.r + (LOGO_SUNNY.r - LOGO_WHITE.r) * u),
    g: Math.round(LOGO_WHITE.g + (LOGO_SUNNY.g - LOGO_WHITE.g) * u),
    b: Math.round(LOGO_WHITE.b + (LOGO_SUNNY.b - LOGO_WHITE.b) * u),
  };
}

function tintBrailleLines(lines, fg) {
  const open = `\x1b[38;2;${fg.r | 0};${fg.g | 0};${fg.b | 0}m`;
  return lines.map((line) =>
    String(line).replace(/[\u2801-\u28FF]+/g, (run) => `${open}${run}${RESET}`),
  );
}

/** Mono braille cache — rasterize once, recolor every pulse frame. */
const monoMarkCache = new Map();

function monoBrailleMark(cols, rows) {
  const key = `${cols}x${rows}`;
  const hit = monoMarkCache.get(key);
  if (hit) return hit;
  const bytes = logoPngBytes();
  if (!bytes) return null;
  const mark = renderImage(cropOpaque(decodeImage(bytes)), {
    cols,
    rows,
    color: false,
    style: 'braille',
    threshold: 0.42,
    dither: false,
    blur: false,
    protocol: 'cells',
    bg: { r: 30, g: 30, b: 30 },
  });
  monoMarkCache.set(key, mark);
  return mark;
}

/**
 * Banner mark from the real Scalattice PNG (Kitty/iTerm/sixel when available,
 * otherwise braille cells). On cells, tint pulses white ↔ sunny via `now`/`fg`.
 */
export function logoMark({
  cols = LOGO_COLS,
  rows = LOGO_ROWS,
  color = true,
  now,
  fg,
  periodMs = LOGO_PULSE_MS,
} = {}) {
  const bytes = logoPngBytes();
  if (bytes) {
    try {
      const proto = detectImageProtocol();
      // Graphics protocols can't cheaply recolor; keep a static sunny mark there.
      if (proto === 'kitty' || proto === 'iterm' || proto === 'sixel') {
        return renderImage(bytes, {
          cols,
          rows,
          color,
          style: 'braille',
          threshold: 0.3,
          dither: false,
          fg: fg || LOGO_SUNNY,
          bg: { r: 30, g: 30, b: 30 },
        });
      }
      const mono = monoBrailleMark(cols, rows);
      if (mono) {
        if (!color) return { ...mono, lines: mono.lines.slice() };
        const tint = fg || logoPulseFg(now ?? Date.now(), periodMs);
        return { ...mono, lines: tintBrailleLines(mono.lines, tint) };
      }
    } catch {
      /* fall through */
    }
  }
  const tint = color ? (fg || logoPulseFg(now ?? Date.now(), periodMs)) : null;
  const paint = tint ? `\x1b[38;2;${tint.r};${tint.g};${tint.b}m${BOLD}` : '';
  return {
    lines: [`${paint}[ ]${color ? RESET : ''}`],
    width: 3,
    protocol: 'fallback',
  };
}

/** @deprecated Prefer logoMark. */
export function logoBraille({ width = 8, height = 8, color = true } = {}) {
  return logoMark({ cols: width, rows: Math.max(1, Math.ceil(height / 2)), color }).lines;
}

export function logoCellWidth(lines) {
  const s = String(lines[0] || '');
  if (s.includes('\x1b_G') || s.includes('\x1b]1337;') || s.includes('\x1bP')) return LOGO_COLS;
  return s
    .replace(/\x1b_G[^\x1b]*\x1b\\/g, '')
    .replace(/\x1b\]1337;[^\x07]*\x07/g, '')
    .replace(/\x1bP[^]*?\x1b\\/g, '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .length;
}

export { LOGO_FILE, LOGO_PNG, LOGO_URL, detectImageProtocol, loadImageFile };
