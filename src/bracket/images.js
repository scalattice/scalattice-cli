import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { looksBinary, resolveWorkspacePath } from './paths.js';

const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
const MAX_BYTES = 8 * 1024 * 1024;
const CHIP_RE = /\[Image\s*#(\d+)\]/gi;

function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.bmp') return 'image/bmp';
  return 'image/jpeg';
}

function mimeToExt(mime) {
  if (mime === 'image/png') return '.png';
  if (mime === 'image/gif') return '.gif';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/bmp') return '.bmp';
  return '.jpg';
}

function extractCandidates(text) {
  const out = [];
  const src = String(text || '');
  for (const m of src.matchAll(/!\[[^\]]*]\(([^)]+)\)/g)) out.push(m[1]);
  for (const m of src.matchAll(/file:\/\/[^\s"'<>]+/gi)) out.push(m[0]);
  for (const m of src.matchAll(/(?:^|\s)((?:\.\.?\/)?[^\s]+?\.(?:png|jpe?g|gif|webp|bmp))/gi)) {
    out.push(m[1]);
  }
  // Quoted / bare absolute paths dropped by terminals
  for (const m of src.matchAll(/['"]([^'"]+\.(?:png|jpe?g|gif|webp|bmp))['"]/gi)) {
    out.push(m[1]);
  }
  for (const m of src.matchAll(/(?:^|\s)((?:\/|[A-Za-z]:\\)[^\s]+?\.(?:png|jpe?g|gif|webp|bmp))/gi)) {
    out.push(m[1]);
  }
  return [...new Set(out.map((s) => String(s).trim().replace(/^<|>$/g, '')))];
}

function fileUrlToPath(raw) {
  const s = String(raw || '');
  if (!/^file:/i.test(s)) return s;
  try {
    const u = new URL(s);
    let p = decodeURIComponent(u.pathname || '');
    // Windows file:///C:/...
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    return p;
  } catch {
    return s.replace(/^file:\/\//i, '');
  }
}

export function collectImagePaths(text, cwd) {
  const hits = [];
  for (const rel of extractCandidates(text)) {
    const candidate = fileUrlToPath(rel);
    if (!IMAGE_RE.test(candidate)) continue;
    let abs;
    try {
      if (path.isAbsolute(candidate)) abs = path.resolve(candidate);
      else abs = resolveWorkspacePath(cwd, candidate).abs;
    } catch {
      continue;
    }
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      const buf = fs.readFileSync(abs);
      if (!looksBinary(buf) && st.size > 32) continue;
      hits.push({
        rel: path.relative(path.resolve(cwd || process.cwd()), abs).replaceAll('\\', '/') || path.basename(abs),
        abs,
        mime: mimeOf(abs),
      });
    } catch {
      /* skip */
    }
  }
  return hits;
}

/** Persist clipboard / in-memory bytes under tmp for the session turn. */
export function writeAttachmentFile({ bytes, mime, name } = {}) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (!buf.length) throw new Error('empty image');
  if (buf.length > MAX_BYTES) throw new Error('image too large (max 8 MiB)');
  const dir = path.join(os.tmpdir(), 'scalattice-bracket-images');
  fs.mkdirSync(dir, { recursive: true });
  const ext = mimeToExt(mime || sniffMime(buf) || 'image/png');
  const file = path.join(dir, name || `paste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  fs.writeFileSync(file, buf);
  return { abs: file, mime: mime || sniffMime(buf) || 'image/png', bytes: buf };
}

function sniffMime(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49) return 'image/gif';
  if (buf.length > 11 && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function attachmentFromPath(filePath, cwd = process.cwd()) {
  const abs = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : resolveWorkspacePath(cwd, filePath).abs;
  const st = fs.statSync(abs);
  if (!st.isFile() || st.size > MAX_BYTES) throw new Error('image unreadable or too large');
  const bytes = fs.readFileSync(abs);
  if (!IMAGE_RE.test(abs) && !sniffMime(bytes)) throw new Error('not an image file');
  return {
    abs,
    mime: sniffMime(bytes) || mimeOf(abs),
    bytes,
    rel: path.relative(path.resolve(cwd), abs).replaceAll('\\', '/') || path.basename(abs),
  };
}

export function chipFor(n) {
  return `[Image #${n}]`;
}

export function nextChipIndex(text, attachments = []) {
  let max = 0;
  for (const a of attachments || []) max = Math.max(max, Number(a?.id) || 0);
  const src = String(text || '');
  for (const m of src.matchAll(CHIP_RE)) {
    max = Math.max(max, Number(m[1]) || 0);
  }
  return max + 1;
}

/**
 * Pull image paths out of pasted / dropped text. Returns
 * { text, paths } where text has path tokens replaced with chips once attached.
 */
export function peelImagePathsFromPaste(raw, cwd) {
  let text = String(raw || '').replace(/\r/g, '');
  const found = collectImagePaths(text, cwd);
  if (!found.length) return { text, paths: [] };
  const paths = [];
  for (const hit of found) {
    // Remove common path spellings from the paste so we leave a clean chip.
    const variants = [
      hit.abs,
      hit.rel,
      `file://${hit.abs}`,
      `'${hit.abs}'`,
      `"${hit.abs}"`,
      `'${hit.rel}'`,
      `"${hit.rel}"`,
    ];
    for (const v of variants) {
      if (v && text.includes(v)) text = text.split(v).join(' ').replace(/[ \t]{2,}/g, ' ').trim();
    }
    paths.push(hit);
  }
  return { text: text.trim(), paths };
}

export function buildUserContent(text, { cwd, attachments = [] } = {}) {
  const parts = [];
  const body = String(text || '');
  if (body.trim()) parts.push({ type: 'text', text: body });

  const seen = new Set();
  const add = (abs, mime) => {
    const key = path.resolve(abs);
    if (seen.has(key)) return;
    seen.add(key);
    let b64;
    try {
      b64 = fs.readFileSync(key).toString('base64');
    } catch {
      return;
    }
    parts.push({
      type: 'image_url',
      image_url: { url: `data:${mime || mimeOf(key)};base64,${b64}` },
    });
  };

  for (const att of attachments || []) {
    if (att?.bytes && Buffer.isBuffer(att.bytes)) {
      const mime = att.mime || sniffMime(att.bytes) || 'image/png';
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${mime};base64,${att.bytes.toString('base64')}` },
      });
      continue;
    }
    if (att?.abs) add(att.abs, att.mime);
  }

  for (const img of collectImagePaths(body, cwd)) add(img.abs, img.mime);

  if (parts.length === 0) return String(text || '');
  if (parts.length === 1 && parts[0].type === 'text') return parts[0].text;
  if (!parts.some((p) => p.type === 'text')) parts.unshift({ type: 'text', text: body || '(image)' });
  return parts;
}

export function userContentWithImages(text, cwd) {
  return buildUserContent(text, { cwd, attachments: [] });
}

export function contentHasImages(content) {
  if (Array.isArray(content)) return content.some((p) => p?.type === 'image_url' || p?.type === 'image');
  return collectImagePaths(String(content || ''), process.cwd()).length > 0;
}

export function looksLikeVisionModel(id) {
  const s = String(id || '').toLowerCase();
  return s.includes('vl') || s.includes('vision') || s.includes('image');
}

export { IMAGE_RE, MAX_BYTES, mimeOf };
