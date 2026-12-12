import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stdin as input, stdout as output } from 'node:process';
import { isImagePasteChord, readClipboardImage } from './clipboard.js';
import {
  attachmentFromPath,
  chipFor,
  nextChipIndex,
  peelImagePathsFromPaste,
  writeAttachmentFile,
} from './images.js';
import {
  logoMark,
  logoSizeForRows,
  logoPulseFgFromPhase,
  LOGO_PULSE_MS,
  LOGO_PULSE_BUSY_MS,
} from './logo.js';
import { markdownToAnsi, stripAnsi as stripMd, visibleWidth } from './markdown.js';
import { contentText } from './session.js';
import { toolSummary } from './tools.js';
import { createHoldDetector, startRecording, transcribeFile } from './voice.js';
import {
  ACCENT,
  ACCENT_SOFT,
  BOLD,
  BORDER,
  DIM,
  ITALIC,
  MUTED,
  RED,
  RESET,
  TEXT,
  THINK,
  THINK_DIM,
} from './theme.js';
const PASTE_ON = '\x1b[?2004h';
const PASTE_OFF = '\x1b[?2004l';
const SHOW = '\x1b[?25h';
const HIDE = '\x1b[?25l';
const ALT_ON = '\x1b[?1049h';
const ALT_OFF = '\x1b[?1049l';
const THINK_GUTTER = '  ┊ ';
/** status + box (3–4) + mode/model footer under the box */
const INPUT_BLOCK = 6;
const MAX_RECORDS = 4000;
const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
const MOUSE_OFF = '\x1b[?1000l\x1b[?1006l\x1b[?1002l\x1b[?1003l';
/** Ask xterm-like hosts to report Ctrl+Enter / Ctrl+Backspace as CSI (when supported). */
const MODKEYS_ON = '\x1b[>4;2m';
const MODKEYS_OFF = '\x1b[>4;0m';

const tty = () => Boolean(input.isTTY && output.isTTY);

export function formatElapsed(ms) {
  const s = Math.max(0, Number(ms) || 0) / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${m}m ${String(rem).padStart(2, '0')}s`;
}

/**
 * Plain Enter submits. Bare \\n is Ctrl+J (newline), not submit — Claude Code style.
 * Enter often arrives as \\r, \\r\\n, or keypad \\x1bOM.
 */
export function splitLineSubmit(chunk) {
  const s = String(chunk || '');
  const m = /^(.*?)(\r\n|\r|\x1bOM)/.exec(s);
  if (!m) return null;
  return { line: m[1], rest: s.slice(m[0].length) };
}

/**
 * Enter accepts the visible slash ghost (first match) even when several commands share a prefix.
 * `/se` + ghost `curity ` → `/security `.
 */
export function commitSlashGhost(line, ghost) {
  const s = String(line || '');
  const g = String(ghost || '');
  if (!g || !s.startsWith('/')) return s;
  return `${s}${g}`;
}

/** Delete one word (letters/digits); punctuation splits words — Claude Code style. */
export function deleteWordBackward(text) {
  const s = String(text || '');
  if (!s) return '';
  if (/\[Image #\d+\]\s*$/.test(s)) return s.replace(/\s*\[Image #\d+\]\s*$/, '');
  let i = s.length;
  while (i > 0 && /\s/.test(s[i - 1])) i -= 1;
  if (i > 0 && /[A-Za-z0-9]/.test(s[i - 1])) {
    while (i > 0 && /[A-Za-z0-9]/.test(s[i - 1])) i -= 1;
  } else {
    while (i > 0 && !/\s/.test(s[i - 1]) && !/[A-Za-z0-9]/.test(s[i - 1])) i -= 1;
  }
  return s.slice(0, i);
}

/** Ctrl+W style: delete back to previous whitespace (whole path / flag). Keep the space. */
export function deleteWhitespaceBackward(text) {
  const s = String(text || '');
  if (!s) return '';
  if (/\[Image #\d+\]\s*$/.test(s)) return s.replace(/\s*\[Image #\d+\]\s*$/, '');
  let i = s.length;
  while (i > 0 && /\s/.test(s[i - 1])) i -= 1;
  while (i > 0 && !/\s/.test(s[i - 1])) i -= 1;
  return s.slice(0, i);
}

function bsAsCtrlBackspace() {
  const env = process.env.SCALATTICE_BRACKET_BS_AS_CTRL_BACKSPACE;
  if (env === '0' || env === 'false') return false;
  if (env === '1' || env === 'true') return true;
  // Windows / WSL: ^H is usually Ctrl+Backspace (Claude Code default).
  if (process.platform === 'win32' || process.env.WT_SESSION) return true;
  try {
    if (fs.existsSync('/proc/version') && /microsoft|wsl/i.test(fs.readFileSync('/proc/version', 'utf8'))) {
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

/**
 * True when this CSI / esc is a modified Enter meant as newline (not submit).
 * Claude Code: Enter submits; Shift+Enter / Ctrl+Enter / Ctrl+J insert a line break.
 * Plain Enter arrives as \\r / \\r\\n and is handled by splitLineSubmit — not here.
 */
export function isMultilineBreakSeq(seq) {
  const s = String(seq || '');
  // Alt+Enter (Option as Meta) — common macOS fallback
  if (s === '\x1b\r' || s === '\x1b\n') return true;
  // xterm modifyOtherKeys: CSI 13;<mod>~  or  CSI 27;<mod>;13~
  if (/^\x1b\[13;\d+~$/.test(s)) return true;
  if (/^\x1b\[27;\d+;13~$/.test(s)) return true;
  // Kitty / CSI u keyboard protocol
  if (/^\x1b\[13;\d+u$/.test(s)) return true;
  if (/^\x1b\[27;\d+;13u$/.test(s)) return true;
  return false;
}

/** True when this CSI / esc is Ctrl+Backspace or Alt+Backspace. */
export function isDeleteWordSeq(seq) {
  const s = String(seq || '');
  // Alt+Backspace / Option+Delete
  if (s === '\x1b\x7f' || s === '\x1b\b') return true;
  // modifyOtherKeys / CSI u: Ctrl+Backspace
  if (s === '\x1b[127;5u' || s === '\x1b[127;5~') return true;
  if (s === '\x1b[27;5;127~' || s === '\x1b[27;5;8~') return true;
  if (s === '\x1b[8;5~') return true;
  return false;
}

/** Ctrl+Up / Ctrl+Down — scroll the transcript (plain arrows recall slash history). */
export function ctrlArrowScrollDir(seq) {
  const s = String(seq || '');
  // xterm: CSI 1;5A / CSI 1;5B  (also CSI 5A / 5B on some hosts)
  if (/^\x1b\[(?:1;)?5A$/.test(s) || s === '\x1b[1;5A') return 1;
  if (/^\x1b\[(?:1;)?5B$/.test(s) || s === '\x1b[1;5B') return -1;
  // modifyOtherKeys / CSI u arrow forms with Ctrl
  if (/^\x1b\[(?:27;5;65~|65;5u)$/.test(s)) return 1; // rare
  if (/^\x1b\[(?:27;5;66~|66;5u)$/.test(s)) return -1;
  return 0;
}

/**
 * Ctrl+Left / Ctrl+Right — move by word in the input.
 * Returns -1 (left), 1 (right), or 0.
 * Also accepts Alt+Left/Right (meta-b / meta-f style on some hosts).
 */
export function ctrlArrowWordDir(seq) {
  const s = String(seq || '');
  // xterm: CSI 1;5D / CSI 1;5C (also CSI 5D / 5C); Alt often ;3
  if (/^\x1b\[(?:1;)?[35]D$/.test(s)) return -1;
  if (/^\x1b\[(?:1;)?[35]C$/.test(s)) return 1;
  // modifyOtherKeys: CSI 27;<mod>;68~ (Left) / ;67~ (Right) — D=68, C=67 in some encodings
  // More commonly: CSI 27;5;10000~ style unused; arrow letters stay as CSI 1;5D
  // Kitty CSI u: 1;5D already covered; also 68/67 with mod 5
  if (/^\x1b\[(?:27;[35];68~|68;[35]u)$/.test(s)) return -1;
  if (/^\x1b\[(?:27;[35];67~|67;[35]u)$/.test(s)) return 1;
  // readline-ish Alt+B / Alt+F when Option is Meta
  if (s === '\x1bb' || s === '\x1bB') return -1;
  if (s === '\x1bf' || s === '\x1bF') return 1;
  return 0;
}

/** Jump cursor to the start of the previous/current word (Ctrl+Left). */
export function wordBoundaryLeft(text, cursor) {
  const s = String(text || '');
  let i = Math.max(0, Math.min(Number(cursor) || 0, s.length));
  if (i <= 0) return 0;
  i -= 1;
  while (i > 0 && /\s/.test(s[i])) i -= 1;
  if (/[A-Za-z0-9]/.test(s[i])) {
    while (i > 0 && /[A-Za-z0-9]/.test(s[i - 1])) i -= 1;
  } else {
    while (i > 0 && !/\s/.test(s[i - 1]) && !/[A-Za-z0-9]/.test(s[i - 1])) i -= 1;
  }
  return i;
}

/** Jump cursor to the start of the next word (Ctrl+Right). */
export function wordBoundaryRight(text, cursor) {
  const s = String(text || '');
  let i = Math.max(0, Math.min(Number(cursor) || 0, s.length));
  const n = s.length;
  if (i >= n) return n;
  if (/[A-Za-z0-9]/.test(s[i])) {
    while (i < n && /[A-Za-z0-9]/.test(s[i])) i += 1;
  } else if (!/\s/.test(s[i])) {
    while (i < n && !/\s/.test(s[i]) && !/[A-Za-z0-9]/.test(s[i])) i += 1;
  }
  while (i < n && /\s/.test(s[i])) i += 1;
  return i;
}

export function isPlainArrowUp(seq) {
  const s = String(seq || '');
  return s === '\x1b[A' || s === '\x1bOA';
}

export function isPlainArrowDown(seq) {
  const s = String(seq || '');
  return s === '\x1b[B' || s === '\x1bOB';
}

function parseSgrMouse(seq) {
  const m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(seq);
  if (!m) return null;
  return {
    type: 'mouse',
    btn: Number(m[1]),
    x: Number(m[2]),
    y: Number(m[3]),
    release: m[4] === 'm',
  };
}

function parseX10Mouse(seq) {
  if (seq.length < 6 || !seq.startsWith('\x1b[M')) return null;
  return {
    type: 'mouse',
    btn: seq.charCodeAt(3) - 32,
    x: seq.charCodeAt(4) - 32,
    y: seq.charCodeAt(5) - 32,
    release: ((seq.charCodeAt(3) - 32) & 3) === 3,
  };
}

/**
 * Split stdin into complete events. Hold incomplete CSI / mouse so a
 * highlight or wheel split across reads cannot leak `64;80;24M` into the prompt.
 */
export function takeInputEvents(raw) {
  let s = String(raw || '');
  const events = [];
  while (s) {
    if (s[0] !== '\x1b') {
      const i = s.indexOf('\x1b');
      const data = i === -1 ? s : s.slice(0, i);
      events.push({ type: 'text', data });
      s = i === -1 ? '' : s.slice(i);
      continue;
    }
    if (s.length === 1) return { events, rest: s };

    if (s[1] === 'O') {
      if (s.length < 3) return { events, rest: s };
      events.push({ type: 'ss3', data: s.slice(0, 3) });
      s = s.slice(3);
      continue;
    }

    if (s[1] === ']') {
      const bel = s.indexOf('\x07');
      const st = s.indexOf('\x1b\\');
      let end = -1;
      if (bel !== -1) end = bel + 1;
      if (st !== -1 && (end === -1 || st + 2 < end)) end = st + 2;
      if (end === -1) return { events, rest: s };
      s = s.slice(end);
      continue;
    }

    if (s[1] === '[') {
      if (s[2] === 'M') {
        if (s.length < 6) return { events, rest: s };
        const mouse = parseX10Mouse(s.slice(0, 6));
        if (mouse) events.push(mouse);
        s = s.slice(6);
        continue;
      }
      let i = 2;
      while (i < s.length) {
        const c = s.charCodeAt(i);
        if (c >= 0x20 && c <= 0x3f) {
          i += 1;
          continue;
        }
        if (c >= 0x40 && c <= 0x7e) {
          const seq = s.slice(0, i + 1);
          s = s.slice(i + 1);
          const mouse = parseSgrMouse(seq);
          events.push(mouse || { type: 'csi', data: seq });
          i = -1;
          break;
        }
        s = s.slice(1);
        i = -1;
        break;
      }
      if (i === -1) continue;
      return { events, rest: s };
    }

    events.push({ type: 'esc', data: s.slice(0, 2) });
    s = s.slice(2);
  }
  return { events, rest: '' };
}

function paint(code, s) {
  return tty() ? `${code}${s}${RESET}` : s;
}

function pkgVersion() {
  try {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
    return JSON.parse(fs.readFileSync(file, 'utf8')).version || '';
  } catch {
    return '';
  }
}

const SIDE_MIN_COLS = 100;
const SIDE_W = 34;

function termWidth() {
  const cols = Number(output.columns) || 80;
  return Math.max(40, cols > 1 ? cols - 1 : cols);
}

function rows() {
  return Math.max(12, output.rows || 24);
}

export function layoutFrame({ columns, chats, explorer } = {}) {
  const cols = Math.max(40, Number(columns) || 80);
  const hasSide = (Array.isArray(explorer) && explorer.length > 0) || Array.isArray(chats);
  const showSide = hasSide && cols >= SIDE_MIN_COLS;
  const sideW = showSide ? SIDE_W : 0;
  return { cols, showSide, sideW, mainW: showSide ? cols - sideW : cols };
}

function strip(s) {
  return stripMd(s);
}

function visLen(s) {
  return visibleWidth(s);
}

function fit(text, w) {
  const max = Math.max(0, Number(w) || 0);
  let out = String(text || '');
  // Never truncate graphics payloads — pad/clip the text side only.
  if (/\x1b_G|\x1b\]1337;|\x1bP/.test(out)) {
    const pad = Math.max(0, max - visLen(out));
    return `${out}${' '.repeat(pad)}`;
  }
  if (visLen(out) > max) {
    out = paint(MUTED, `${strip(out).slice(0, Math.max(0, max - 1))}…`);
  }
  return `${out}${' '.repeat(Math.max(0, max - visLen(out)))}`;
}

function hline(w, left, mid, right, color = BORDER) {
  const bar = `${left}${mid.repeat(Math.max(0, w - 2))}${right}`;
  return tty() ? `${color}${bar}${RESET}` : bar;
}

function row(w, inner, color = BORDER) {
  const pad = fit(inner, Math.max(0, w - 4));
  if (!tty()) return `│ ${pad} │`;
  return `${color}│${RESET} ${pad} ${color}│${RESET}`;
}

function identityLines(meta = {}) {
  const ver = meta.version ? ` v${meta.version}` : '';
  const approvals = meta.yolo ? 'yolo' : 'approvals on';
  const gap = '  ';
  const eyebrow = paint(ACCENT, `${BOLD}BRACKET`);
  const dir = meta.workspaceCwd || meta.cwd || process.cwd();
  const wsLabel = String(meta.workspaceName || '').trim() || 'Global';
  const status = [meta.provider, meta.model, meta.mode, approvals].filter(Boolean).join(' · ');
  const rest = [
    eyebrow,
    `${paint(ACCENT, `${BOLD}Scalattice Bracket`)}${paint(ACCENT_SOFT, ver)}`,
    `${paint(MUTED, 'Workspace - ')}${paint(ACCENT, wsLabel)}`,
    `${paint(MUTED, 'Workspace Directory - ')}${paint(TEXT, dir)}`,
  ];
  if (meta.chat) rest.push(paint(ACCENT, meta.chat));
  rest.push(paint(ACCENT_SOFT, status));
  if (meta.policy) rest.push(paint(MUTED, meta.policy));
  if (meta.email) rest.push(paint(MUTED, meta.email));
  for (const line of meta.credits || []) {
    if (line) rest.push(paint(MUTED, line));
  }
  const size = logoSizeForRows(rest.length);
  const mark = logoMark({
    cols: size.cols,
    rows: size.rows,
    color: tty(),
    now: meta.logoNow,
    fg: meta.logoFg,
    periodMs: meta.logoPeriodMs,
  });
  const markW = mark.width || size.cols;
  const indent = `${' '.repeat(markW)}${gap}`;
  const n = Math.max(mark.lines.length, rest.length);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const text = rest[i] || '';
    const left = mark.lines[i] ?? ' '.repeat(markW);
    out.push(`${left}${gap}${text}`);
  }
  return out;
}

/** Flatten meta.explorer, or synthesize a simple chat list for older callers/tests. */
export function chatPanelItems(meta = {}) {
  if (Array.isArray(meta.explorer) && meta.explorer.length) {
    return meta.explorer.map((row, i) => ({
      ...row,
      n: row.kind === 'chat' ? i + 1 : 0,
      title: row.title || row.name || 'item',
    }));
  }
  const chats = Array.isArray(meta.chats) ? meta.chats : [];
  const items = [];
  const currentId = meta.currentId;
  const scope = String(meta.workspaceName || '').trim() || 'Global';
  items.push({
    kind: 'workspace',
    id: 'scope',
    workspaceId: '',
    title: scope,
    depth: 0,
    current: true,
    openable: false,
    n: 0,
  });
  if (currentId && !chats.some((c) => c.id === currentId)) {
    items.push({
      kind: 'chat',
      n: 1,
      id: currentId,
      title: meta.chat || 'New chat',
      depth: 1,
      current: true,
      openable: true,
    });
  }
  for (let i = 0; i < chats.length; i += 1) {
    const c = chats[i];
    items.push({
      kind: 'chat',
      n: i + 1,
      id: c.id,
      title: c.title || 'New chat',
      depth: 1,
      current: Boolean(currentId) && c.id === currentId,
      openable: true,
    });
  }
  return items;
}

function explorerRowLabel(item) {
  const depth = Math.max(0, Number(item.depth) || 0);
  const pad = '  '.repeat(depth);
  if (item.kind === 'workspace') {
    const mark = item.current ? paint(ACCENT, '▼') : paint(MUTED, '▷');
    const title = paint(item.current ? `${BOLD}${TEXT}` : MUTED, item.title || 'Global');
    return `${pad}${mark} ${title}`;
  }
  if (item.kind === 'agent') {
    const mark = paint(MUTED, '·');
    const title = paint(MUTED, item.title || 'agent');
    return `${pad}${mark} ${title}`;
  }
  const mark = item.current ? paint(ACCENT, '▸') : paint(MUTED, ' ');
  const title = paint(item.current ? TEXT : MUTED, item.title || 'New chat');
  return `${pad}${mark} ${title}`;
}

function boxLines(w, inners, { accent = false } = {}) {
  const color = accent ? ACCENT : BORDER;
  return [
    hline(w, '╭', '─', '╮', color),
    ...inners.map((line) => row(w, line, color)),
    hline(w, '╰', '─', '╯', color),
  ];
}

export function chatSidebarView(meta = {}, height = 12, offset = 0) {
  const items = chatPanelItems(meta);
  const inner = Math.max(1, Number(height) - 2);
  const listSlots = Math.max(0, inner - 1);
  const maxOff = Math.max(0, items.length - listSlots);
  const off = Math.min(Math.max(0, Number(offset) || 0), maxOff);
  return {
    items,
    shown: items.slice(off, off + listSlots),
    offset: off,
    maxOff,
    listSlots,
  };
}

export function renderChatPanel(meta = {}, { height, offset = 0, width } = {}) {
  const h = Math.max(3, Number(height) || 12);
  const w = Math.max(12, Number(width) || SIDE_W);
  const view = chatSidebarView(meta, h, offset);
  const innerH = Math.max(1, h - 2);
  const more = view.offset > 0 || view.offset < view.maxOff;
  const titleBits = [paint(TEXT, `${BOLD}Explorer`)];
  if (view.offset > 0) titleBits.unshift(paint(MUTED, '↑'));
  if (view.maxOff > 0 && view.offset < view.maxOff) titleBits.push(paint(MUTED, '↓'));
  const inner = [titleBits.join(' ')];
  for (const item of view.shown) inner.push(explorerRowLabel(item));
  if (!view.shown.length) inner.push(paint(MUTED, 'No workspaces'));
  if (more && inner.length < innerH) {
    inner.push(paint(MUTED, `${view.offset + 1}-${view.offset + view.shown.length}/${view.items.length}`));
  }
  while (inner.length < innerH) inner.push('');
  return boxLines(w, inner.slice(0, innerH));
}

export function renderBanner(meta = {}) {
  const version = meta.version === undefined ? pkgVersion() : meta.version;
  const body = { ...meta, version };
  const lay = layoutFrame({
    columns: meta.columns || termWidth(),
    chats: meta.chats,
    explorer: meta.explorer,
  });
  return boxLines(lay.mainW, identityLines(body), { accent: true }).join('\n');
}

export function renderIntro(meta = {}) {
  const banner = renderBanner(meta);
  const lay = layoutFrame({
    columns: meta.columns || termWidth(),
    chats: meta.chats,
    explorer: meta.explorer,
  });
  const hint = lay.showSide
    ? '/help [command]   /settings   /exit   Ctrl+↑↓ scroll   wheel explorer'
    : '/help [command]   /chat   /workspace   /api   /settings   /exit   Ctrl+↑↓ scroll';
  return `${banner}\n\n  ${paint(MUTED, hint)}`;
}

export function wrapLine(text, maxW) {
  const max = Math.max(1, Number(maxW) || 80);
  const s = String(text || '');
  const lines = [];
  let vis = 0;
  let buf = '';
  let sgr = '';
  let oscHref = '';
  let i = 0;
  const oscOpen = (uri) => (uri ? `\x1b]8;;${uri}\x1b\\` : '');
  const oscClose = '\x1b]8;;\x1b\\';
  const emit = () => {
    if (oscHref) buf += oscClose;
    lines.push(buf);
    buf = `${oscOpen(oscHref)}${sgr}`;
    vis = 0;
  };
  while (i < s.length) {
    if (s[i] === '\x1b') {
      if (s.startsWith('\x1b]8;', i)) {
        let j = i + 4;
        let end = s.length;
        let term = 0;
        while (j < s.length) {
          if (s[j] === '\x07') {
            end = j;
            term = 1;
            break;
          }
          if (s[j] === '\x1b' && s[j + 1] === '\\') {
            end = j;
            term = 2;
            break;
          }
          j += 1;
        }
        const seq = s.slice(i, end + term);
        const body = s.slice(i + 4, end);
        const semi = body.indexOf(';');
        oscHref = semi === -1 ? '' : body.slice(semi + 1);
        buf += seq;
        i += seq.length;
        continue;
      }
      const rest = s.slice(i);
      const m = rest.match(/^\x1b\[[0-9;]*m/) || rest.match(/^\x1b\[[0-9;]*[A-Za-z]/);
      const seq = m ? m[0] : rest.slice(0, 2);
      buf += seq;
      if (seq.endsWith('m')) {
        sgr = seq === '\x1b[0m' ? '' : `${sgr}${seq}`;
      }
      i += seq.length;
      continue;
    }
    if (s[i] === '\n') {
      emit();
      i += 1;
      continue;
    }
    if (vis >= max) emit();
    buf += s[i];
    vis += 1;
    i += 1;
  }
  lines.push(buf);
  return lines;
}

export function historyWindow(lines, height, offset) {
  const h = Math.max(1, Number(height) || 1);
  const all = Array.isArray(lines) ? lines : [];
  const maxOff = Math.max(0, all.length - h);
  const off = Math.min(Math.max(0, Number(offset) || 0), maxOff);
  const start = Math.max(0, all.length - h - off);
  const slice = all.slice(start, start + h);
  while (slice.length < h) slice.push('');
  return { slice, offset: off, maxOff, start };
}

/** Split markdown into plain text chunks and fenced code folds. */
export function splitMarkdownFolds(text) {
  const src = String(text || '');
  const chunks = [];
  const re = /```([^\n`]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) chunks.push({ kind: 'text', text: src.slice(last, m.index) });
    const lang = String(m[1] || '').trim();
    const body = String(m[2] || '').replace(/\n$/, '');
    const lines = body.split('\n');
    chunks.push({
      kind: 'fold',
      title: lang ? `code · ${lang}` : 'code',
      lines,
      expanded: false,
    });
    last = m.index + m[0].length;
  }
  if (last < src.length) chunks.push({ kind: 'text', text: src.slice(last) });
  if (!chunks.length) chunks.push({ kind: 'text', text: src });
  return chunks;
}

export function introRowCount(meta = {}) {
  return renderIntro(meta).split('\n').length;
}

/** Stream thinking into italic guttered lines. `state` is mutated across chunks. */
export function thinkDeltaToAnsi(text, state = {}, opts = {}) {
  const limit = Math.max(16, (opts.width || termWidth()) - THINK_GUTTER.length - 2);
  const next = {
    open: Boolean(state.open),
    col: Number(state.col) || 0,
    lineStart: state.lineStart !== false,
  };
  let out = '';
  const body = (s) => paint(`${ITALIC}${DIM}${THINK}`, s);
  const gut = () => paint(`${DIM}${THINK_DIM}`, THINK_GUTTER);

  if (!next.open) {
    out += `\n${paint(`${ITALIC}${DIM}${THINK_DIM}`, `${THINK_GUTTER}think`)}\n`;
    next.open = true;
    next.lineStart = true;
    next.col = 0;
  }

  let run = '';
  const flush = () => {
    if (!run) return;
    if (next.lineStart) {
      out += gut();
      next.lineStart = false;
    }
    out += body(run);
    run = '';
  };

  for (const ch of String(text || '')) {
    if (ch === '\r') continue;
    if (ch === '\n') {
      flush();
      out += '\n';
      next.lineStart = true;
      next.col = 0;
      continue;
    }
    if (next.col >= limit) {
      flush();
      out += '\n';
      next.lineStart = true;
      next.col = 0;
    }
    run += ch;
    next.col += 1;
  }
  flush();
  return { text: out, state: next };
}

/** Line containing `cursor` and column within that line (for the input box). */
export function inputLineAtCursor(value, cursor) {
  const s = String(value || '');
  const c = Math.max(0, Math.min(Number(cursor) || 0, s.length));
  const lineStart = s.lastIndexOf('\n', Math.max(0, c - 1)) + 1;
  const nl = s.indexOf('\n', c);
  const lineEnd = nl === -1 ? s.length : nl;
  return { line: s.slice(lineStart, lineEnd), col: c - lineStart, lineStart, lineEnd };
}

export function isPlainArrowLeft(s) {
  return s === '\x1b[D' || s === '\x1bOD';
}

export function isPlainArrowRight(s) {
  return s === '\x1b[C' || s === '\x1bOC';
}

function renderInputLines(w, value, { busy = false, hint = '', ghost = '', footerRight = '', cursor } = {}) {
  const innerW = w - 6;
  const raw = String(value || '');
  const atEnd = cursor == null || cursor >= raw.length;
  const cur = atEnd ? raw.length : Math.max(0, Math.min(Number(cursor) || 0, raw.length));
  const { line, col } = inputLineAtCursor(raw, cur);
  const caretW = tty() && !busy ? 1 : 0;
  const room = Math.max(0, innerW - caretW);
  let start = 0;
  if (line.length > room) {
    start = Math.max(0, col - Math.max(0, room - 1));
    if (start + room > line.length) start = Math.max(0, line.length - room);
  }
  const shown = line.slice(start, start + room);
  const caretAt = Math.max(0, Math.min(col - start, shown.length));
  const before = shown.slice(0, caretAt);
  const after = shown.slice(caretAt);
  const atLineEnd = cur >= raw.length || raw[cur] === '\n';
  const ghostText =
    atEnd || atLineEnd ? String(ghost || '').slice(0, Math.max(0, room - shown.length)) : '';
  const caret = tty() && !busy ? paint(ACCENT, '█') : '';
  const ghostPaint = ghostText ? paint(DIM, ghostText) : '';
  const pad = Math.max(0, room - shown.length - ghostText.length);
  const prompt = paint(busy ? MUTED : ACCENT, '>');
  const lines = [
    hline(w, '╭', '─', '╮'),
    `│ ${prompt} ${before}${caret}${after}${ghostPaint}${' '.repeat(pad)} │`,
  ];
  if (hint) {
    const h = String(hint).slice(0, Math.max(0, innerW));
    lines.push(`│   ${paint(MUTED, h)}${' '.repeat(Math.max(0, innerW - h.length))} │`);
  }
  lines.push(hline(w, '╰', '─', '╯'));
  const fr = String(footerRight || '').trim();
  if (fr) {
    const labeled = paint(MUTED, fr);
    const gap = Math.max(0, w - visLen(labeled));
    lines.push(`${' '.repeat(gap)}${labeled}`);
  } else {
    lines.push('');
  }
  return lines;
}

export function createTui(opts = {}) {
  const complete = typeof opts.complete === 'function' ? opts.complete : null;
  const getCwd = typeof opts.cwd === 'function' ? opts.cwd : () => opts.cwd || process.cwd();
  const getAuth = typeof opts.getAuth === 'function' ? opts.getAuth : () => null;
  const getVoice = typeof opts.getVoice === 'function' ? opts.getVoice : () => ({ enabled: false, mode: 'hold' });
  const getFooterStatus =
    typeof opts.getFooterStatus === 'function' ? opts.getFooterStatus : () => ({ mode: '', model: '' });
  let raw = false;
  let pasting = false;
  let pasteBuf = '';
  let inBuf = '';
  let lineBuf = '';
  /** Insertion point in lineBuf (0..length). */
  let cursor = 0;
  let attachments = [];
  let waiter = null;
  let thinkOpen = false;
  let wrotePrefix = false;
  let thinkState = { open: false, col: 0, lineStart: true };
  let bannerMeta = null;
  let scrollTop = 2;
  let alive = false;
  let busySince = 0;
  let cancelWork = null;
  let cancelArmed = false;
  let tick = null;
  let logoTick = null;
  let logoPhase = 0;
  let logoPhaseAt = Date.now();
  let records = [];
  let partial = '';
  let viewOffset = 0;
  /** When scrolled up, pin this absolute top line so new output doesn't yank the view. */
  let viewAnchorTop = null;
  let foldSeq = 0;
  let foldHits = [];
  let paintSoon = null;
  let tabCycle = null;
  let tabHint = '';
  let ghostSuffix = '';
  let chatHits = [];
  let chatOffset = 0;
  let voiceHint = '';
  let voiceRec = null;
  let voiceBusy = false;
  /** Newest slash submits at the end. Plain ↑/↓ recall these only. */
  let slashHistory = [];
  let slashHistIdx = -1;
  let slashHistDraft = '';

  const hold = createHoldDetector({
    onWarmup() {
      voiceHint = 'keep holding…';
      paintInput();
    },
    onStart() {
      beginVoiceRecord().catch((err) => {
        voiceHint = err?.message || String(err);
        paintInput();
      });
    },
    onEnd() {
      endVoiceRecord().catch((err) => {
        voiceHint = err?.message || String(err);
        paintInput();
      });
    },
  });

  function inputHint() {
    if (voiceHint) return voiceHint;
    if (voiceRec) return getVoice()?.mode === 'tap' ? '● REC · tap space to send' : 'listening…';
    const v = getVoice();
    if (v?.enabled && !lineBuf && !busySince) {
      return v.mode === 'tap' ? 'tap space to speak' : 'hold space to speak';
    }
    if (attachments.length && !lineBuf.startsWith('/')) {
      return `${attachments.length} image${attachments.length > 1 ? 's' : ''} attached · Ctrl+V paste`;
    }
    return tabHint || '';
  }

  /** Live slash suggestions while typing; Tab accepts the dim ghost suffix. */
  function refreshLiveComplete() {
    ghostSuffix = '';
    if (!complete || busySince || pasting) {
      if (!lineBuf.startsWith('/')) tabHint = '';
      return;
    }
    if (!lineBuf.startsWith('/')) {
      tabHint = '';
      tabCycle = null;
      return;
    }
    let result;
    try {
      result = complete(lineBuf);
    } catch {
      tabHint = '';
      return;
    }
    const matches = result?.matches || [];
    tabHint = result?.hint || matches.map((m) => String(m).trim()).slice(0, 8).join('  ');
    if (!matches.length) {
      // Keep instructional hints for free-text args (NAME, URL, SECRET…).
      tabCycle = null;
      return;
    }
    // Prefer a real extension: completed when it grows the buffer, else first match.
    // Ambiguous prefixes (e.g. /se → /security|/settings) still get a visible ghost.
    const completed = result.completed ? String(result.completed) : '';
    const best =
      completed.startsWith(lineBuf) && completed.length > lineBuf.length
        ? completed
        : matches.find((m) => String(m).startsWith(lineBuf) && String(m).length > lineBuf.length) || '';
    if (best) ghostSuffix = String(best).slice(lineBuf.length);
    if (!tabCycle || !matches.includes(lineBuf)) {
      tabCycle = { matches, i: -1, hint: tabHint };
    }
  }

  function addAttachment(att) {
    const n = nextChipIndex(lineBuf, attachments);
    attachments.push({ ...att, id: n });
    const chip = chipFor(n);
    if (!lineBuf.includes(chip)) {
      const add = `${lineBuf && !/\s$/.test(lineBuf) ? ' ' : ''}${chip}`;
      setLineBuf(`${lineBuf.slice(0, cursor)}${add}${lineBuf.slice(cursor)}`, cursor + add.length);
    }
    tabCycle = null;
    tabHint = '';
    paintInput();
    return n;
  }

  async function pasteClipboardImage() {
    const img = readClipboardImage();
    if (!img) return false;
    const saved = writeAttachmentFile({ bytes: img.bytes, mime: img.mime });
    addAttachment({ abs: saved.abs, mime: saved.mime, bytes: saved.bytes, source: 'clipboard' });
    voiceHint = '';
    return true;
  }

  function attachPaths(paths) {
    for (const p of paths || []) {
      try {
        const att = p.abs ? p : attachmentFromPath(p, getCwd());
        addAttachment({
          abs: att.abs,
          mime: att.mime,
          bytes: att.bytes,
          rel: att.rel,
          source: 'path',
        });
      } catch {
        /* skip bad paths */
      }
    }
  }

  function ingestPastedText(rawText) {
    const { text, paths } = peelImagePathsFromPaste(rawText, getCwd());
    if (paths.length) attachPaths(paths);
    if (text) {
      setLineBuf(`${lineBuf.slice(0, cursor)}${text}${lineBuf.slice(cursor)}`, cursor + text.length);
      tabCycle = null;
      tabHint = '';
      paintInput();
    }
  }

  async function beginVoiceRecord() {
    if (voiceRec || voiceBusy || busySince) return;
    const v = getVoice();
    if (!v?.enabled) return;
    voiceHint = 'listening…';
    paintInput();
    try {
      voiceRec = startRecording();
    } catch (err) {
      voiceHint = err?.message || String(err);
      hold.reset();
      paintInput();
    }
  }

  async function endVoiceRecord({ submit = false } = {}) {
    if (!voiceRec) {
      voiceHint = '';
      paintInput();
      return;
    }
    const handle = voiceRec;
    voiceRec = null;
    voiceBusy = true;
    voiceHint = 'transcribing…';
    paintInput();
    try {
      const file = await handle.stop();
      hold.reset();
      if (!file) {
        voiceHint = 'No audio captured';
        return;
      }
      const text = await transcribeFile(file, {
        auth: getAuth(),
        language: getVoice()?.language || 'en',
      });
      try {
        fs.unlinkSync(file);
      } catch {
        /* ignore */
      }
      if (text) {
        const add = `${lineBuf && !/\s$/.test(lineBuf) ? ' ' : ''}${text}`;
        setLineBuf(`${lineBuf.slice(0, cursor)}${add}${lineBuf.slice(cursor)}`, cursor + add.length);
        if (submit && text.trim().split(/\s+/).length >= 3 && waiter?.kind === 'line') {
          const value = lineBuf;
          setLineBuf('');
          tabCycle = null;
          tabHint = '';
          voiceHint = '';
          paintInput();
          finishWait((w) => w.resolve(value));
          return;
        }
      } else {
        voiceHint = 'No speech detected';
      }
    } catch (err) {
      voiceHint = err?.message || String(err);
    } finally {
      voiceBusy = false;
      if (voiceHint === 'transcribing…') voiceHint = '';
      paintInput();
    }
  }

  function frame() {
    return layoutFrame({
      columns: termWidth(),
      chats: bannerMeta?.chats,
      explorer: bannerMeta?.explorer,
    });
  }

  function write(s) {
    output.write(s);
  }

  function layoutTop(meta) {
    const total = rows();
    const intro = introRowCount(meta);
    const maxTop = Math.max(3, total - INPUT_BLOCK - 4);
    return Math.min(intro + 2, maxTop);
  }

  function scrollBottom() {
    return Math.max(scrollTop, rows() - INPUT_BLOCK);
  }

  function viewHeight() {
    return Math.max(1, scrollBottom() - scrollTop + 1);
  }

  function foldHeader(rec) {
    const n = Array.isArray(rec.lines) ? rec.lines.length : 0;
    const mark = rec.expanded ? '▼' : '▶';
    const title = rec.title || 'output';
    return `  ${paint(ACCENT, mark)} ${paint(MUTED, title)} ${paint(DIM, `(${n} line${n === 1 ? '' : 's'} · click)`)}`;
  }

  function recLines(rec, w) {
    if (!rec) return [];
    if (typeof rec === 'string') return wrapLine(rec, w);
    if (rec.kind === 'fold') {
      const out = [...wrapLine(foldHeader(rec), w)];
      if (rec.expanded) {
        for (const line of rec.lines || []) {
          out.push(...wrapLine(`    ${paint(MUTED, line)}`, w));
        }
      }
      return out;
    }
    if (rec.kind === 'md') {
      const lead = rec.lead || '';
      const painted = markdownToAnsi(rec.text, { color: tty(), width: w });
      const parts = String(painted).split('\n');
      const out = [];
      for (let i = 0; i < parts.length; i += 1) {
        const chunk = i === 0 && lead ? `${lead}${parts[i]}` : parts[i];
        out.push(...wrapLine(chunk, w));
      }
      return out;
    }
    return wrapLine(rec.text || '', w);
  }

  function buildVisual() {
    const w = frame().mainW;
    const lines = [];
    const foldAt = [];
    const push = (texts, foldId = null) => {
      for (const t of texts) {
        foldAt[lines.length] = foldId;
        lines.push(t);
      }
    };
    for (const rec of records) {
      if (rec?.kind === 'fold') {
        push(recLines(rec, w), rec.id);
      } else {
        push(recLines(rec, w), null);
      }
    }
    if (partial) push(wrapLine(partial, w), null);
    return { lines, foldAt };
  }

  function visualLines() {
    return buildVisual().lines;
  }

  function syncScrollAnchor() {
    const vis = visualLines();
    const h = viewHeight();
    if (viewOffset <= 0) {
      viewAnchorTop = null;
      return;
    }
    const win = historyWindow(vis, h, viewOffset);
    viewAnchorTop = win.start;
  }

  function applyScrollAnchor() {
    if (viewAnchorTop == null) return;
    const vis = visualLines();
    const h = viewHeight();
    const maxOff = Math.max(0, vis.length - h);
    viewOffset = Math.min(maxOff, Math.max(0, vis.length - h - viewAnchorTop));
  }

  function sideChatHits() {
    if (!bannerMeta) return [];
    const lay = frame();
    if (!lay.showSide) return [];
    const view = chatSidebarView(bannerMeta, rows(), chatOffset);
    chatOffset = view.offset;
    const x0 = lay.mainW + 1;
    const x1 = lay.cols;
    // row 1 = top border, row 2 = title → first list row is 3
    return view.shown
      .map((item, i) =>
        item.openable
          ? {
              row: 3 + i,
              x0,
              x1,
              n: item.n || 0,
              id: item.id,
              kind: item.kind || 'chat',
              workspaceId: item.workspaceId,
              chatId: item.chatId || (item.kind === 'chat' ? item.id : ''),
            }
          : null
      )
      .filter(Boolean);
  }

  function paintMain(row, text) {
    const lay = frame();
    write(`\x1b[${row};1H${fit(text || '', lay.mainW)}`);
  }

  function paintSidebar() {
    if (!tty() || !alive || !bannerMeta) return;
    const lay = frame();
    if (!lay.showSide) return;
    const view = chatSidebarView(bannerMeta, rows(), chatOffset);
    chatOffset = view.offset;
    const lines = renderChatPanel(bannerMeta, { height: rows(), offset: chatOffset, width: lay.sideW });
    const col = lay.mainW + 1;
    for (let i = 0; i < lines.length; i += 1) {
      write(`\x1b[${i + 1};${col}H${lines[i]}`);
    }
    chatHits = sideChatHits();
  }

  function paintTranscript() {
    if (!tty() || !alive) return;
    applyScrollAnchor();
    const vis = buildVisual();
    const h = viewHeight();
    const win = historyWindow(vis.lines, h, viewOffset);
    viewOffset = win.offset;
    foldHits = [];
    const lay = frame();
    write('\x1b7');
    for (let i = 0; i < h; i += 1) {
      paintMain(scrollTop + i, win.slice[i] || '');
      const abs = win.start + i;
      const foldId = vis.foldAt[abs];
      if (foldId) {
        foldHits.push({
          row: scrollTop + i,
          x0: 1,
          x1: lay.mainW,
          id: foldId,
        });
      }
    }
    write(HIDE);
    write('\x1b8');
  }

  function flushTranscript() {
    if (paintSoon) {
      clearTimeout(paintSoon);
      paintSoon = null;
    }
    paintTranscript();
  }

  function scheduleTranscript() {
    if (paintSoon) return;
    paintTranscript();
    paintSoon = setTimeout(() => {
      paintSoon = null;
      paintTranscript();
    }, 16);
  }

  function append(text) {
    const s = String(text || '');
    if (!s) return;
    const parts = s.split('\n');
    for (let i = 0; i < parts.length; i += 1) {
      partial += parts[i];
      if (i < parts.length - 1) {
        records.push({ kind: 'ansi', text: partial });
        partial = '';
      }
    }
    if (records.length > MAX_RECORDS) {
      records.splice(0, records.length - MAX_RECORDS);
    }
    if (viewAnchorTop != null || viewOffset !== 0) {
      applyScrollAnchor();
      scheduleTranscript();
    } else {
      scheduleTranscript();
    }
  }

  function scrollBy(n) {
    const vis = visualLines();
    const h = viewHeight();
    const maxOff = Math.max(0, vis.length - h);
    viewOffset = Math.min(maxOff, Math.max(0, viewOffset + n));
    syncScrollAnchor();
    if (paintSoon) {
      clearTimeout(paintSoon);
      paintSoon = null;
    }
    paintTranscript();
    paintInput();
  }

  function toggleFold(id) {
    const rec = records.find((r) => r?.kind === 'fold' && r.id === id);
    if (!rec) return;
    rec.expanded = !rec.expanded;
    // Keep the fold header roughly in place after expand/collapse.
    applyScrollAnchor();
    flushTranscript();
    paintInput();
  }

  function pushSlashHistory(line) {
    const s = String(line || '').trim();
    if (!s.startsWith('/')) return;
    if (slashHistory[slashHistory.length - 1] === s) return;
    slashHistory.push(s);
    if (slashHistory.length > 80) slashHistory.shift();
  }

  function resetSlashRecall() {
    slashHistIdx = -1;
    slashHistDraft = '';
  }

  /** dir -1 = older (↑), +1 = newer (↓). Slash commands only. */
  function recallSlash(dir) {
    if (!slashHistory.length) return false;
    if (slashHistIdx < 0) {
      if (dir > 0) return false;
      slashHistDraft = lineBuf;
      slashHistIdx = slashHistory.length - 1;
    } else {
      const next = slashHistIdx + dir;
      if (next < 0) return true;
      if (next >= slashHistory.length) {
        slashHistIdx = -1;
        setLineBuf(slashHistDraft);
        ghostSuffix = '';
        tabCycle = null;
        refreshLiveComplete();
        paintInput();
        return true;
      }
      slashHistIdx = next;
    }
    setLineBuf(slashHistory[slashHistIdx]);
    ghostSuffix = '';
    tabCycle = null;
    tabHint = '';
    refreshLiveComplete();
    paintInput();
    return true;
  }

  function setLineBuf(v, cur) {
    lineBuf = String(v || '');
    cursor = cur == null ? lineBuf.length : Math.max(0, Math.min(Number(cur) || 0, lineBuf.length));
  }

  function moveCursor(delta) {
    cursor = Math.max(0, Math.min(lineBuf.length, cursor + delta));
    if (cursor < lineBuf.length) ghostSuffix = '';
    else refreshLiveComplete();
    paintInput();
  }

  function handleNav(s) {
    if (pasting) return false;
    const wordDir = ctrlArrowWordDir(s);
    if (wordDir && waiter?.kind === 'line') {
      const next =
        wordDir < 0 ? wordBoundaryLeft(lineBuf, cursor) : wordBoundaryRight(lineBuf, cursor);
      setLineBuf(lineBuf, next);
      if (cursor < lineBuf.length) ghostSuffix = '';
      else refreshLiveComplete();
      paintInput();
      return true;
    }
    const ctrlDir = ctrlArrowScrollDir(s);
    if (ctrlDir) {
      scrollBy(ctrlDir);
      return true;
    }
    if (waiter?.kind === 'line' && isPlainArrowLeft(s)) {
      moveCursor(-1);
      return true;
    }
    if (waiter?.kind === 'line' && isPlainArrowRight(s)) {
      moveCursor(1);
      return true;
    }
    if (isPlainArrowUp(s)) {
      if (waiter?.kind === 'line') recallSlash(-1);
      return true;
    }
    if (isPlainArrowDown(s)) {
      if (waiter?.kind === 'line') recallSlash(1);
      return true;
    }
    if (s === '\x1b[5~') {
      scrollBy(Math.max(1, viewHeight() - 1));
      return true;
    }
    if (s === '\x1b[6~') {
      scrollBy(-Math.max(1, viewHeight() - 1));
      return true;
    }
    if (s === '\x1b[H' || s === '\x1b[1~' || s === '\x1b[7~') {
      viewOffset = Number.MAX_SAFE_INTEGER;
      scrollBy(0);
      syncScrollAnchor();
      return true;
    }
    if (s === '\x1b[F' || s === '\x1b[4~' || s === '\x1b[8~') {
      viewOffset = 0;
      viewAnchorTop = null;
      paintTranscript();
      paintInput();
      return true;
    }
    if (s === '\x15') {
      scrollBy(Math.max(1, Math.floor(viewHeight() / 2)));
      return true;
    }
    return false;
  }

  function handleMouse(ev) {
    if (!ev || pasting) return;
    const btn = Number(ev.btn) || 0;
    const wheelUp = btn === 64 || btn === 80 || btn === 96;
    const wheelDown = btn === 65 || btn === 81 || btn === 97;
    if (wheelUp || wheelDown) {
      const lay = frame();
      if (lay.showSide && Number(ev.x) > lay.mainW) {
        scrollChats(wheelUp ? -1 : 1);
      } else {
        scrollBy(wheelUp ? 3 : -3);
      }
      return;
    }
    if ((btn === 0 || btn === 32) && !ev.release && waiter?.kind !== 'key') {
      const x = Number(ev.x);
      const y = Number(ev.y);
      const fold = foldHits.find((h) => y === h.row && x >= h.x0 && x <= h.x1);
      if (fold) {
        toggleFold(fold.id);
        return;
      }
      if (busySince) return;
      const hit = chatHits.find((h) => y === h.row && x >= h.x0 && x <= h.x1);
      if (!hit) return;
      try {
        if (typeof opts.onExplorerSelect === 'function') {
          opts.onExplorerSelect({
            kind: hit.kind,
            id: hit.id,
            workspaceId: hit.workspaceId,
            chatId: hit.chatId,
            n: hit.n,
          });
        } else if (hit.kind === 'chat' && typeof opts.onOpenChat === 'function') {
          opts.onOpenChat({ n: hit.n, id: hit.id });
        }
      } catch {
        /* ignore */
      }
    }
  }

  function scrollChats(n) {
    if (!bannerMeta) return;
    const view = chatSidebarView(bannerMeta, rows(), chatOffset + n);
    chatOffset = view.offset;
    write('\x1b7');
    paintSidebar();
    write(HIDE);
    write('\x1b8');
  }

  function revealCurrentChat() {
    if (!bannerMeta) return;
    const items = chatPanelItems(bannerMeta);
    const cur = items.findIndex((it) => it.kind === 'chat' && it.current);
    if (cur < 0) return;
    const view = chatSidebarView(bannerMeta, rows(), chatOffset);
    if (cur < view.offset) chatOffset = cur;
    else if (view.listSlots && cur >= view.offset + view.listSlots) {
      chatOffset = Math.max(0, cur - view.listSlots + 1);
    }
  }

  function paintInput() {
    if (!tty() || !alive) return;
    const w = frame().mainW;
    const top = Math.max(1, rows() - INPUT_BLOCK + 1);
    const elapsed = busySince ? formatElapsed(Date.now() - busySince) : '';
    const bits = [];
    if (elapsed) bits.push(elapsed);
    if (viewOffset) bits.push(`↑ ${viewOffset}`);
    if (attachments.length) bits.push(`${attachments.length} img`);
    let status = bits.length ? `  ${paint(MUTED, bits.join('  ·  '))}` : '';
    if (strip(status).length > w) {
      status = paint(MUTED, `  ${strip(status).slice(0, Math.max(0, w - 5))}...`);
    }
    const foot = getFooterStatus() || {};
    const footerRight = [foot.mode, foot.model].filter(Boolean).join(' · ');
    const lines = [
      status,
      ...renderInputLines(w, lineBuf, {
        busy: Boolean(busySince),
        hint: inputHint(),
        ghost: busySince ? '' : ghostSuffix,
        footerRight,
        cursor,
      }),
    ];
    write('\x1b7');
    for (let i = 0; i < INPUT_BLOCK; i += 1) {
      paintMain(top + i, lines[i] || '');
    }
    write(HIDE);
    write('\x1b8');
  }

  function logoPeriodMs() {
    return busySince ? LOGO_PULSE_BUSY_MS : LOGO_PULSE_MS;
  }

  /** Advance pulse phase continuously so idle↔busy speed changes don’t jump. */
  function advanceLogoFg() {
    const now = Date.now();
    const period = logoPeriodMs();
    const dt = Math.max(0, now - logoPhaseAt);
    logoPhaseAt = now;
    logoPhase = (logoPhase + dt / period) % 1;
    return logoPulseFgFromPhase(logoPhase);
  }

  function paintHeader({ resetCursor = false } = {}) {
    if (!bannerMeta || !tty()) return;
    const intro = renderIntro({
      ...bannerMeta,
      logoFg: advanceLogoFg(),
      logoPeriodMs: logoPeriodMs(),
    });
    const lines = intro.split('\n');
    scrollTop = layoutTop(bannerMeta);
    revealCurrentChat();
    const bottom = scrollBottom();
    if (!resetCursor) write('\x1b7');
    write('\x1b[?6l\x1b[r');
    for (let i = 0; i < lines.length; i += 1) {
      paintMain(i + 1, lines[i]);
    }
    for (let r = lines.length + 1; r < scrollTop; r += 1) {
      paintMain(r, '');
    }
    write(`\x1b[${scrollTop};${bottom}r`);
    write(HIDE);
    if (resetCursor) write(`\x1b[${scrollTop};1H`);
    else write('\x1b8');
    paintInput();
    paintTranscript();
    paintSidebar();
    startLogoPulse();
  }

  /** Repaint banner only — swap logo tint white↔sunny without touching transcript. */
  function paintLogoPulse() {
    if (!bannerMeta || !tty() || !alive) return;
    const intro = renderIntro({
      ...bannerMeta,
      logoFg: advanceLogoFg(),
      logoPeriodMs: logoPeriodMs(),
    });
    const lines = intro.split('\n');
    write('\x1b7');
    for (let i = 0; i < lines.length; i += 1) {
      paintMain(i + 1, lines[i]);
    }
    write(HIDE);
    write('\x1b8');
  }

  function startLogoPulse() {
    if (!tty() || logoTick) return;
    const frameMs = Math.max(40, Math.round(LOGO_PULSE_BUSY_MS / 24));
    logoTick = setInterval(() => {
      if (!alive || !bannerMeta) return;
      paintLogoPulse();
    }, frameMs);
    if (typeof logoTick.unref === 'function') logoTick.unref();
  }

  function stopLogoPulse() {
    if (!logoTick) return;
    clearInterval(logoTick);
    logoTick = null;
  }

  function stopWork() {
    busySince = 0;
    if (tick) {
      clearInterval(tick);
      tick = null;
    }
  }

  function onResize() {
    if (!alive || !bannerMeta) return;
    paintHeader({ resetCursor: false });
  }

  function closeThink() {
    if (!thinkOpen) return;
    if (!thinkState.lineStart) append('\n');
    append('\n');
    thinkOpen = false;
    thinkState = { open: false, col: 0, lineStart: true };
  }

  function finishWait(fn) {
    const w = waiter;
    waiter = null;
    fn(w);
  }

  function applyTab(reverse = false) {
    if (!complete || busySince) return;
    // First Tab accepts the visible ghost completion.
    if (!reverse && ghostSuffix) {
      setLineBuf(lineBuf.slice(0, cursor) + ghostSuffix + lineBuf.slice(cursor));
      ghostSuffix = '';
      refreshLiveComplete();
      paintInput();
      return;
    }
    if (tabCycle?.matches?.length > 1 && (tabCycle.matches.includes(lineBuf) || tabCycle.i >= 0)) {
      const n = tabCycle.matches.length;
      const start = tabCycle.i < 0 ? (reverse ? 0 : -1) : tabCycle.i;
      tabCycle.i = (start + (reverse ? n - 1 : 1) + n) % n;
      setLineBuf(tabCycle.matches[tabCycle.i]);
      ghostSuffix = '';
      tabHint = tabCycle.hint || '';
      paintInput();
      return;
    }
    let result;
    try {
      result = complete(lineBuf);
    } catch {
      return;
    }
    const matches = result?.matches || [];
    if (!matches.length) return;
    if (result?.completed && result.completed !== lineBuf) {
      setLineBuf(result.completed);
      ghostSuffix = '';
      tabHint = result.hint || '';
      tabCycle = { matches, i: matches.indexOf(result.completed), hint: tabHint };
      refreshLiveComplete();
      paintInput();
      return;
    }
    if (matches.length === 1) {
      setLineBuf(matches[0]);
      ghostSuffix = '';
      tabHint = result.hint || '';
      tabCycle = { matches, i: 0, hint: tabHint };
      refreshLiveComplete();
      paintInput();
      return;
    }
    tabCycle = { matches, i: reverse ? matches.length - 1 : 0, hint: result.hint || '' };
    setLineBuf(matches[tabCycle.i]);
    ghostSuffix = '';
    tabHint = result.hint || '';
    paintInput();
  }

  function restoreTerminal() {
    try {
      write('\x1b[r');
      write(MOUSE_OFF + PASTE_OFF + MODKEYS_OFF + SHOW + ALT_OFF);
    } catch {
      /* ignore */
    }
    if (raw && typeof input.setRawMode === 'function') {
      try {
        input.setRawMode(false);
      } catch {
        /* ignore */
      }
      raw = false;
    }
  }

  function interruptFromInput() {
    inBuf = '';
    const hadWaiter = Boolean(waiter);
    if (waiter) {
      const err = Object.assign(new Error('Interrupted'), { interrupted: true });
      finishWait((w) => w.reject(err));
    }
    if (busySince && cancelWork) {
      if (cancelArmed) {
        restoreTerminal();
        process.exit(130);
      }
      cancelArmed = true;
      try {
        cancelWork();
      } catch {
        /* ignore */
      }
      return;
    }
    if (!hadWaiter) process.emit('SIGINT');
  }

  function insertNewline() {
    if (waiter?.kind !== 'line' || pasting) return;
    setLineBuf(`${lineBuf.slice(0, cursor)}\n${lineBuf.slice(cursor)}`, cursor + 1);
    resetSlashRecall();
    tabCycle = null;
    refreshLiveComplete();
    voiceHint = 'Shift+Enter / Ctrl+J · newline · Enter sends';
    paintInput();
  }

  function deleteWord(mode = 'word') {
    if (waiter?.kind !== 'line' || pasting) return;
    const left = lineBuf.slice(0, cursor);
    const right = lineBuf.slice(cursor);
    const nextLeft = mode === 'ws' ? deleteWhitespaceBackward(left) : deleteWordBackward(left);
    const before = lineBuf;
    setLineBuf(nextLeft + right, nextLeft.length);
    if (/\[Image #\d+\]/.test(before) && !/\[Image #\d+\]/.test(lineBuf)) {
      const maxId = Math.max(0, ...attachments.map((a) => a.id || 0));
      attachments = attachments.filter((a) => a.id !== maxId);
    }
    resetSlashRecall();
    tabCycle = null;
    refreshLiveComplete();
    paintInput();
  }

  function feedSeq(data) {
    if (waiter?.kind === 'line' && !pasting && data === '\x1b[Z') {
      applyTab(true);
      return;
    }
    if (waiter?.kind === 'line' && !pasting && isMultilineBreakSeq(data)) {
      insertNewline();
      return;
    }
    if (waiter?.kind === 'line' && !pasting && isDeleteWordSeq(data)) {
      deleteWord('word');
      return;
    }
    if (waiter?.kind === 'line' && !pasting && data === '\x1b[3~') {
      // Delete (forward)
      if (cursor < lineBuf.length) {
        setLineBuf(lineBuf.slice(0, cursor) + lineBuf.slice(cursor + 1), cursor);
        resetSlashRecall();
        tabCycle = null;
        refreshLiveComplete();
        paintInput();
      }
      return;
    }
    if (handleNav(data)) return;
    if (data === '\x1b[200~') {
      pasting = true;
      pasteBuf = '';
      return;
    }
    if (data === '\x1b[201~') {
      pasting = false;
      if (waiter?.kind === 'line' && pasteBuf) ingestPastedText(pasteBuf);
      pasteBuf = '';
      return;
    }
    // Keypad Enter still submits.
    if (data === '\x1bOM') feedText('\r');
  }

  function feedEsc(data) {
    if (waiter?.kind === 'line' && !pasting && isMultilineBreakSeq(data)) {
      insertNewline();
      return;
    }
    if (waiter?.kind === 'line' && !pasting && isDeleteWordSeq(data)) {
      deleteWord('word');
      return;
    }
    if (handleNav(data)) return;
  }

  function feedText(s) {
    if (!s) return;
    if (s.includes('\x03')) {
      if (voiceRec) {
        voiceRec.stop().catch(() => {});
        voiceRec = null;
        hold.reset();
        voiceHint = '';
        paintInput();
        return;
      }
      interruptFromInput();
      return;
    }
    if (waiter?.kind === 'line' && !pasting && isImagePasteChord(s)) {
      pasteClipboardImage().then((ok) => {
        if (!ok) voiceHint = 'Clipboard has no image (drag a file or Ctrl+V a screenshot)';
        paintInput();
      });
      return;
    }
    if (waiter?.kind === 'line' && !pasting && s === '\t') {
      applyTab(false);
      return;
    }
    if (handleNav(s)) return;
    if (!waiter) return;
    if (s === '\x04') {
      if (waiter.kind === 'line') {
        finishWait((w) => w.resolve('/exit'));
      }
      return;
    }
    if (waiter.kind === 'key') {
      const ch = s[0];
      if (ch && ch !== '\x1b') finishWait((w) => w.resolve(ch.toLowerCase()));
      return;
    }
    if (waiter.kind === 'line' && !pasting) {
      // Voice: hold/tap Space (Claude Code / Codex style)
      const voice = getVoice();
      if (voice?.enabled && !busySince && (s === ' ' || /^ +$/.test(s))) {
        if (voice.mode === 'tap') {
          if (!lineBuf && !voiceRec && !voiceBusy) {
            beginVoiceRecord();
            return;
          }
          if (voiceRec) {
            endVoiceRecord({ submit: true });
            return;
          }
        } else if (s === ' ' || s.length === 1) {
          const act = hold.onSpace();
          if (act === 'warmup') {
            setLineBuf(`${lineBuf.slice(0, cursor)} ${lineBuf.slice(cursor)}`, cursor + 1);
            // strip warmup spaces once recording starts — handled in onStart path via hold
            paintInput();
            return;
          }
          if (act === 'start') {
            // Drop the spaces typed during warmup
            const next = lineBuf.replace(/ +$/g, '');
            setLineBuf(next, Math.min(cursor, next.length));
            paintInput();
            return;
          }
          if (act === 'eat') return;
        }
      }
      // Ctrl+J → newline (Claude Code). Ctrl+Enter often arrives as CSI (feedSeq).
      if (s === '\n' || s.startsWith('\n')) {
        insertNewline();
        if (s.length > 1) feedText(s.slice(1));
        return;
      }
      const hit = splitLineSubmit(s);
      if (hit) {
        setLineBuf(`${lineBuf.slice(0, cursor)}${hit.line}${lineBuf.slice(cursor)}`);
        const value = commitSlashGhost(lineBuf, ghostSuffix);
        pushSlashHistory(value);
        resetSlashRecall();
        setLineBuf('');
        tabCycle = null;
        tabHint = '';
        ghostSuffix = '';
        voiceHint = '';
        paintInput();
        finishWait((w) => w.resolve(value));
        if (hit.rest) feedText(hit.rest);
        return;
      }
    }
    // Ctrl+W — delete back to whitespace (Claude / readline).
    if (s === '\x17') {
      deleteWord('ws');
      return;
    }
    // Ctrl+Backspace often arrives as ^H on Windows; plain Backspace is usually DEL.
    if (s === '\b' && bsAsCtrlBackspace()) {
      deleteWord('word');
      return;
    }
    if (s === '\x7f' || s === '\b') {
      if (cursor > 0 && /\[Image #\d+\]$/.test(lineBuf.slice(0, cursor))) {
        const next = lineBuf.slice(0, cursor).replace(/\s*\[Image #\d+\]$/, '') + lineBuf.slice(cursor);
        setLineBuf(next, next.length - (lineBuf.length - cursor));
        const maxId = Math.max(0, ...attachments.map((a) => a.id || 0));
        attachments = attachments.filter((a) => a.id !== maxId);
      } else if (cursor > 0) {
        setLineBuf(lineBuf.slice(0, cursor - 1) + lineBuf.slice(cursor), cursor - 1);
      }
      resetSlashRecall();
      tabCycle = null;
      refreshLiveComplete();
      waiter.redraw();
      return;
    }
    if (pasting) {
      pasteBuf += s.replace(/\r/g, '');
      return;
    }
    const add = s;
    if (add >= ' ' && add !== '\t') {
      setLineBuf(lineBuf.slice(0, cursor) + add + lineBuf.slice(cursor), cursor + add.length);
      resetSlashRecall();
      tabCycle = null;
      refreshLiveComplete();
      waiter.redraw();
    }
  }

  function onData(chunk) {
    const rawChunk = String(chunk);
    if (rawChunk.includes('\x03')) {
      interruptFromInput();
      return;
    }
    inBuf += rawChunk;
    const { events, rest } = takeInputEvents(inBuf);
    inBuf = rest.length > 96 ? '' : rest;
    for (const ev of events) {
      if (ev.type === 'mouse') handleMouse(ev);
      else if (ev.type === 'csi' || ev.type === 'ss3') feedSeq(ev.data);
      else if (ev.type === 'esc') feedEsc(ev.data);
      else if (ev.type === 'text') feedText(ev.data);
    }
  }

  return {
    enter() {
      if (!tty()) return;
      alive = true;
      if (typeof input.setRawMode === 'function') {
        input.setRawMode(true);
        raw = true;
      }
      input.resume();
      input.setEncoding('utf8');
      write(ALT_ON + PASTE_ON + MOUSE_ON + MODKEYS_ON + HIDE);
      write('\x1b[2J\x1b[H');
      input.on('data', onData);
      output.on('resize', onResize);
    },
    leave() {
      alive = false;
      stopLogoPulse();
      stopWork();
      cancelWork = null;
      cancelArmed = false;
      if (paintSoon) {
        clearTimeout(paintSoon);
        paintSoon = null;
      }
      output.off('resize', onResize);
      input.off('data', onData);
      inBuf = '';
      restoreTerminal();
      try {
        input.pause();
        if (typeof input.unref === 'function') input.unref();
      } catch {
        /* ignore */
      }
    },
    banner(meta) {
      bannerMeta = { ...(meta || {}) };
      if (!tty()) {
        write(`${renderIntro(bannerMeta)}\n\n`);
        return;
      }
      paintHeader({ resetCursor: true });
    },
    updateBanner(patch = {}) {
      if (!bannerMeta) return;
      bannerMeta = { ...bannerMeta, ...patch };
      paintHeader({ resetCursor: false });
    },
    clearTranscript() {
      records = [];
      partial = '';
      viewOffset = 0;
      viewAnchorTop = null;
      foldHits = [];
      if (!tty()) return;
      paintTranscript();
      paintInput();
    },
    beginWork(onCancel) {
      busySince = Date.now();
      cancelArmed = false;
      cancelWork = typeof onCancel === 'function' ? onCancel : null;
      if (tick) clearInterval(tick);
      tick = setInterval(() => paintInput(), 100);
      paintInput();
    },
    endWork() {
      cancelWork = null;
      cancelArmed = false;
      stopWork();
      if (paintSoon) {
        clearTimeout(paintSoon);
        paintSoon = null;
      }
      flushTranscript();
      paintInput();
    },
    note(s) {
      append('\n');
      for (const line of String(s || '').split('\n')) {
        append(`  ${paint(MUTED, line)}\n`);
      }
      flushTranscript();
      paintInput();
    },
    user(s) {
      viewOffset = 0;
      viewAnchorTop = null;
      append(`\n${paint(TEXT, `${BOLD}you`)}  ${s}\n`);
      flushTranscript();
    },
    startAssistant() {
      closeThink();
      wrotePrefix = false;
      append('\n');
    },
    writeDelta(part) {
      const p = typeof part === 'string' ? { type: 'content', text: part } : part;
      if (!p?.text) return;
      if (p.type === 'thinking') {
        const painted = thinkDeltaToAnsi(p.text, thinkState, { width: frame().mainW });
        thinkState = painted.state;
        thinkOpen = true;
        append(painted.text);
        return;
      }
      closeThink();
      if (!wrotePrefix) {
        if (partial) {
          records.push({ kind: 'ansi', text: partial });
          partial = '';
        }
        records.push({
          kind: 'md',
          lead: '',
          text: '',
        });
        wrotePrefix = true;
      }
      const last = records[records.length - 1];
      if (last?.kind === 'md') last.text += p.text;
      else records.push({ kind: 'md', text: p.text, lead: '' });
      if (records.length > MAX_RECORDS) {
        records.splice(0, records.length - MAX_RECORDS);
      }
      scheduleTranscript();
    },
    writeAssistant(chunk) {
      this.writeDelta(typeof chunk === 'string' ? { type: 'content', text: chunk } : chunk);
    },
    endAssistant() {
      closeThink();
      // Turn large fenced code dumps into click-to-expand folds.
      for (let i = records.length - 1; i >= 0; i -= 1) {
        const rec = records[i];
        if (rec?.kind !== 'md' || !/```/.test(rec.text || '')) continue;
        const chunks = splitMarkdownFolds(rec.text);
        if (chunks.length === 1 && chunks[0].kind === 'text') break;
        const built = [];
        for (const chunk of chunks) {
          if (chunk.kind === 'fold') {
            // Only fold bulky fences; tiny snippets stay inline.
            if ((chunk.lines || []).length < 6 && chunk.lines.join('\n').length < 400) {
              built.push({
                kind: 'md',
                lead: '',
                text: `\`\`\`\n${(chunk.lines || []).join('\n')}\n\`\`\`\n`,
              });
            } else {
              foldSeq += 1;
              built.push({
                kind: 'fold',
                id: `code-${foldSeq}`,
                title: chunk.title || 'code',
                lines: (chunk.lines || []).map((l) =>
                  l.length > 160 ? `${l.slice(0, 157)}…` : l
                ),
                expanded: false,
              });
            }
          } else if (String(chunk.text || '').trim()) {
            built.push({ kind: 'md', lead: '', text: chunk.text });
          }
        }
        records.splice(i, 1, ...built);
        break;
      }
      append('\n');
      if (paintSoon) {
        clearTimeout(paintSoon);
        paintSoon = null;
      }
      flushTranscript();
    },
    replaceAssistant(text) {
      const next = String(text || '');
      for (let i = records.length - 1; i >= 0; i -= 1) {
        if (records[i]?.kind === 'md') {
          if (next.trim()) records[i].text = next;
          else records.splice(i, 1);
          break;
        }
      }
      flushTranscript();
    },
    tool(summary) {
      append(`  ${paint(ACCENT, '▸')} ${paint(MUTED, summary)}\n`);
    },
    toolResult(result) {
      const text = String(result || '').trim();
      if (!text) return;
      const err = /^Error:/i.test(text);
      const rawLines = text.split('\n');
      const lines = rawLines.map((l) => (l.length > 160 ? `${l.slice(0, 157)}…` : l));
      // Tiny results stay inline; everything else is a collapsed fold.
      if (lines.length <= 3 && text.length <= 240) {
        for (const line of lines) append(`    ${paint(err ? RED : MUTED, line)}\n`);
        return;
      }
      foldSeq += 1;
      if (partial) {
        records.push({ kind: 'ansi', text: partial });
        partial = '';
      }
      records.push({
        kind: 'fold',
        id: `tool-${foldSeq}`,
        title: err ? 'tool error' : 'tool output',
        lines,
        expanded: false,
      });
      scheduleTranscript();
    },
    error(s) {
      append(`\n  ${paint(RED, s)}\n`);
    },
    replay(messages) {
      this.clearTranscript();
      for (const m of messages || []) {
        if (m?.role === 'user') {
          const text = contentText(m);
          if (text) this.user(text);
        } else if (m?.role === 'assistant') {
          const text = contentText(m);
          if (text) {
            this.startAssistant();
            this.writeDelta({ type: 'content', text });
            this.endAssistant();
          }
          for (const call of m.tool_calls || []) {
            this.tool(toolSummary(call));
          }
        } else if (m?.role === 'tool') {
          const text = contentText(m).split('\n')[0];
          if (text) this.note(text.length > 120 ? `${text.slice(0, 117)}…` : text);
        }
      }
    },
    async readLine({ initial = '' } = {}) {
      if (!tty()) {
        throw new Error('Bracket needs a terminal. Use: scalattice bracket --print "…"');
      }
      setLineBuf(String(initial || ''));
      // Keep attachments only when restoring a failed send that still references chips.
      if (!/\[Image #\d+\]/i.test(lineBuf)) attachments = [];
      voiceHint = '';
      hold.reset();
      paintInput();
      return new Promise((resolve, reject) => {
        waiter = {
          kind: 'line',
          resolve,
          reject,
          redraw() {
            paintInput();
          },
        };
      });
    },
    /** Drain image attachments for the just-submitted prompt. */
    takeAttachments() {
      const out = attachments.slice();
      attachments = [];
      return out;
    },
    attachImageFiles(paths = []) {
      attachPaths(paths);
    },
    async approve(toolName, summary) {
      this.note(
        `Allow ${toolName}?\n${summary}\n[y]es  [n]o  [a]lways   Ctrl+C cancels`
      );
      const key = await new Promise((resolve, reject) => {
        waiter = { kind: 'key', resolve, reject };
      });
      return key;
    },
  };
}
