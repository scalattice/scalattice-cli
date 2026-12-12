import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Read an image from the host clipboard (Claude Code / Codex style).
 * Returns { bytes, mime } or null. Over SSH this reads the remote host clipboard.
 */

function run(cmd, args, opts = {}) {
  try {
    return spawnSync(cmd, args, {
      encoding: opts.encoding || 'buffer',
      maxBuffer: opts.maxBuffer || 12 * 1024 * 1024,
      timeout: opts.timeout || 4000,
      windowsHide: true,
      ...opts,
    });
  } catch {
    return null;
  }
}

function sniffMime(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {
    if (buf.length > 11 && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  }
  return null;
}

function fromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  const mime = sniffMime(buf);
  if (!mime) return null;
  return { bytes: buf, mime };
}

function macClipboardImage() {
  // Prefer pngpaste if present; else osascript → temp PNG.
  const pngpaste = run('pngpaste', ['-']);
  if (pngpaste?.status === 0 && pngpaste.stdout?.length) {
    const hit = fromBuffer(Buffer.from(pngpaste.stdout));
    if (hit) return hit;
  }
  const tmp = path.join(os.tmpdir(), `bracket-clip-${process.pid}-${Date.now()}.png`);
  const script = `
    set png_data to the clipboard as «class PNGf»
    set fp to open for access POSIX file "${tmp.replace(/"/g, '\\"')}" with write permission
    write png_data to fp
    close access fp
  `;
  const r = run('osascript', ['-e', script], { encoding: 'utf8' });
  if (r?.status === 0 && fs.existsSync(tmp)) {
    try {
      const hit = fromBuffer(fs.readFileSync(tmp));
      return hit;
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function linuxClipboardImage() {
  const tries = [
    ['wl-paste', ['--type', 'image/png']],
    ['wl-paste', ['-t', 'image/png']],
    ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o']],
    ['xclip', ['-selection', 'clipboard', '-t', 'image/jpeg', '-o']],
  ];
  for (const [cmd, args] of tries) {
    const r = run(cmd, args);
    if (r?.status === 0 && r.stdout?.length) {
      const hit = fromBuffer(Buffer.from(r.stdout));
      if (hit) return hit;
    }
  }
  return null;
}

function windowsClipboardImage() {
  const tmp = path.join(os.tmpdir(), `bracket-clip-${process.pid}-${Date.now()}.png`);
  const ps = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
$img = [System.Windows.Forms.Clipboard]::GetImage()
if ($null -eq $img) { exit 2 }
$img.Save('${tmp.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
`;
  const r = run('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 8000 });
  if (r?.status === 0 && fs.existsSync(tmp)) {
    try {
      return fromBuffer(fs.readFileSync(tmp));
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function wslClipboardImage() {
  // Prefer Linux tools (WSLg), then Windows clipboard via powershell.exe.
  return linuxClipboardImage() || windowsClipboardImage();
}

export function readClipboardImage() {
  const plat = process.platform;
  if (plat === 'darwin') return macClipboardImage();
  if (plat === 'win32') return windowsClipboardImage();
  if (fs.existsSync('/proc/version')) {
    try {
      const v = fs.readFileSync('/proc/version', 'utf8');
      if (/microsoft|wsl/i.test(v)) return wslClipboardImage();
    } catch {
      /* fall through */
    }
  }
  return linuxClipboardImage();
}

/** True when Ctrl+V / Alt+V should try the image clipboard. */
export function isImagePasteChord(data) {
  const s = String(data || '');
  // Ctrl+V
  if (s === '\x16') return true;
  // Alt+V (meta) — common on Windows / WSL for Claude Code parity
  if (s === '\x1bv' || s === '\x1bV') return true;
  return false;
}
