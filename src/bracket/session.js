import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir } from '../config.js';
import { tableHeader } from './theme.js';
import { normalizeWorkspaceId } from './workspace.js';

const POINTER = 'last.json';

export function sessionStoreDir() {
  return path.join(dataDir(), 'bracket-sessions');
}

function ensureDir() {
  const dir = sessionStoreDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function safeId(id) {
  return String(id || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
}

function sessionFile(id) {
  const safe = safeId(id);
  if (!safe || safe === 'last') throw new Error('Invalid chat id.');
  return path.join(sessionStoreDir(), `${safe}.json`);
}

function writeJson(file, body) {
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

function readJson(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return parsed && typeof parsed === 'object' ? parsed : null;
}

export function newChatId() {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function contentText(msg) {
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content.map((part) => part?.text || part?.content || '').join('');
  }
  return msg.content == null ? '' : String(msg.content);
}

export function titleFromMessages(messages) {
  const user = (messages || []).find((m) => m?.role === 'user');
  const line = contentText(user).split('\n')[0].trim().replace(/\s+/g, ' ');
  if (!line) return 'New chat';
  return line.length > 48 ? `${line.slice(0, 45)}...` : line;
}

function pointerPath() {
  return path.join(sessionStoreDir(), POINTER);
}

function writePointer(id) {
  writeJson(pointerPath(), { currentId: id });
}

/** Newest updatedAt/createdAt already on disk, in ms. Used so two saves in the same millisecond still sort. */
function latestStampMs() {
  let max = 0;
  let names = [];
  try {
    names = fs.readdirSync(sessionStoreDir());
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!name.endsWith('.json') || name === POINTER) continue;
    try {
      const rec = readJson(path.join(sessionStoreDir(), name));
      const t = Date.parse(rec?.updatedAt || rec?.createdAt || '') || 0;
      if (t > max) max = t;
    } catch {
      /* skip bad files */
    }
  }
  return max;
}

function nextStampIso() {
  return new Date(Math.max(Date.now(), latestStampMs() + 1)).toISOString();
}

function readPointer() {
  try {
    return readJson(pointerPath());
  } catch {
    return null;
  }
}

export function loadSession(id) {
  try {
    const rec = readJson(sessionFile(id));
    if (!rec) return null;
    if (!rec.id) rec.id = safeId(id);
    rec.workspaceId = normalizeWorkspaceId(rec.workspaceId);
    return rec;
  } catch {
    return null;
  }
}

function migrateLegacyLast() {
  const raw = readPointer();
  if (!raw) return null;
  if (raw.currentId) return loadSession(raw.currentId);
  if (!Array.isArray(raw.messages)) return null;
  const id = raw.id && raw.id !== 'last' ? raw.id : newChatId();
  const body = saveSession({ ...raw, id });
  return body;
}

export function saveSession(record = {}) {
  const dir = ensureDir();
  const id = safeId(record.id);
  const finalId = !id || id === 'last' ? newChatId() : id;
  const prev = loadSession(finalId);
  const messages = Array.isArray(record.messages) ? record.messages : prev?.messages || [];
  let title = String(record.title || '').trim();
  if (!title) {
    const prevTitle = prev?.title || '';
    title = !prevTitle || prevTitle === 'New chat' ? titleFromMessages(messages) : prevTitle;
  }
  const workspaceId =
    record.workspaceId !== undefined
      ? normalizeWorkspaceId(record.workspaceId)
      : normalizeWorkspaceId(prev?.workspaceId);
  // Only bump recency when the transcript grows (a turn was sent) or touch:true.
  // Opening / renaming / moving a chat must not reorder the explorer list.
  const prevLen = Array.isArray(prev?.messages) ? prev.messages.length : 0;
  const touch =
    record.touch === true || !prev || messages.length > prevLen;
  const body = {
    id: finalId,
    title,
    cwd: record.cwd || prev?.cwd || '',
    workspaceId,
    model: record.model || prev?.model || '',
    messages,
    createdAt: record.createdAt || prev?.createdAt || nextStampIso(),
    updatedAt: touch
      ? nextStampIso()
      : prev.updatedAt || prev.createdAt || nextStampIso(),
  };
  writeJson(path.join(dir, `${finalId}.json`), body);
  writePointer(finalId);
  return body;
}

/**
 * Resume the last chat that belongs to the active workspace scope.
 * `workspaceId` '' = home (non-workspaced). Pass undefined to ignore scope.
 */
export function loadLastSession({ workspaceId } = {}) {
  try {
    const rec = migrateLegacyLast();
    if (!rec) return null;
    if (workspaceId === undefined) return rec;
    const want = normalizeWorkspaceId(workspaceId);
    if (normalizeWorkspaceId(rec.workspaceId) === want) return rec;
    const latest = listSessions({ workspaceId: want, limit: 1 })[0];
    return latest ? loadSession(latest.id) : null;
  } catch {
    return null;
  }
}

export function summarizeSession(rec) {
  const messages = rec?.messages || [];
  return {
    id: rec.id,
    title: rec.title || titleFromMessages(messages),
    cwd: rec.cwd || '',
    workspaceId: normalizeWorkspaceId(rec.workspaceId),
    model: rec.model || '',
    updatedAt: rec.updatedAt || rec.createdAt || '',
    createdAt: rec.createdAt || '',
    turns: messages.filter((m) => m?.role === 'user').length,
  };
}

/**
 * List chats for one scope. Default workspaceId '' = home (no workspace).
 * Pass workspaceId: null / omit with { any: true } for every chat (admin/debug).
 */
export function listSessions({ workspaceId = '', limit = 40, any = false } = {}) {
  let names = [];
  try {
    names = fs.readdirSync(sessionStoreDir()).filter((name) => name.endsWith('.json') && name !== POINTER);
  } catch {
    return [];
  }
  const want = normalizeWorkspaceId(workspaceId);
  const rows = [];
  for (const name of names) {
    try {
      const rec = readJson(path.join(sessionStoreDir(), name));
      if (!rec || !Array.isArray(rec.messages)) continue;
      if (!rec.id) rec.id = name.replace(/\.json$/, '');
      const row = summarizeSession(rec);
      if (!any && row.workspaceId !== want) continue;
      rows.push(row);
    } catch {
      /* skip bad files */
    }
  }
  rows.sort((a, b) => {
    const byTime = String(b.updatedAt).localeCompare(String(a.updatedAt));
    if (byTime) return byTime;
    return String(b.id).localeCompare(String(a.id));
  });
  return rows.slice(0, Math.max(1, Number(limit) || 40));
}

export function resolveSessionRef(query, { list, workspaceId = '' } = {}) {
  const q = String(query || '').trim();
  if (!q) return { error: 'Name a chat. /chat list shows this scope; /chat 2 opens number 2.' };
  if (/^all$/i.test(q)) {
    return {
      error: workspaceId
        ? 'In a workspace, /chat list only shows this workspace. /workspace exit for Global.'
        : 'In Global, /chat list only shows work with no workspace. /workspace use NAME to enter one.',
    };
  }

  const loadRow = (row) => {
    const session = loadSession(row.id);
    return session ? { session } : null;
  };

  const rows =
    Array.isArray(list) && list.length
      ? list
      : listSessions({ workspaceId: normalizeWorkspaceId(workspaceId), limit: 120 });

  if (/^\d+$/.test(q)) {
    const n = Number(q);
    if (n >= 1 && n <= rows.length) {
      const hit = loadRow(rows[n - 1]);
      if (hit) return hit;
    }
    return {
      error: `No chat ${q} here. /chat list${workspaceId ? '' : ' · /workspace list'}`,
    };
  }

  const pool = listSessions({ workspaceId: normalizeWorkspaceId(workspaceId), limit: 120 });
  const exact = pool.find((row) => row.id === q);
  if (exact) {
    const hit = loadRow(exact);
    if (hit) return hit;
  }
  const prefixed = pool.filter((row) => row.id.startsWith(q));
  if (prefixed.length === 1) {
    const hit = loadRow(prefixed[0]);
    if (hit) return hit;
  }
  if (prefixed.length > 1) {
    return { error: `Several matches start with ${q}. Use a fuller id.`, matches: prefixed };
  }
  const needle = q.toLowerCase();
  const titled = pool.filter((row) => String(row.title).toLowerCase().includes(needle));
  if (titled.length === 1) {
    const hit = loadRow(titled[0]);
    if (hit) return hit;
  }
  if (titled.length > 1) {
    return { error: `Several matches for ${q}. Use /chat list and /chat N.`, matches: titled };
  }
  return {
    error: workspaceId
      ? `No match for ${q} in this workspace. /chat list · /workspace exit`
      : `No match for ${q} in Global. /chat list · /workspace use NAME`,
  };
}

function removeChatSideData(id) {
  const safe = safeId(id);
  if (!safe || safe === 'last') return;
  for (const dir of [
    path.join(sessionStoreDir(), safe),
    path.join(dataDir(), 'bracket-checkpoints', safe),
  ]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

export function deleteSession(id, { workspaceId } = {}) {
  const rec = loadSession(id);
  if (!rec) return false;
  try {
    fs.unlinkSync(sessionFile(id));
  } catch {
    return false;
  }
  removeChatSideData(rec.id || id);
  const pointer = readPointer();
  if (pointer?.currentId === rec.id) {
    const scope = workspaceId !== undefined ? normalizeWorkspaceId(workspaceId) : normalizeWorkspaceId(rec.workspaceId);
    const next = listSessions({ workspaceId: scope, limit: 1 })[0];
    if (next) writePointer(next.id);
    else {
      try {
        fs.unlinkSync(pointerPath());
      } catch {
        /* none */
      }
    }
  }
  return true;
}

/** Rename a saved chat without bumping recency. Returns the saved record or null. */
export function renameSession(id, title) {
  const rec = loadSession(id);
  if (!rec) return null;
  const next = String(title || '').trim();
  if (!next) throw new Error('Title is required.');
  return saveSession({ ...rec, title: next, touch: false });
}

/** Move a chat into a workspace (or '' for home). Returns the saved record or null. */
export function moveSessionWorkspace(id, workspaceId) {
  const rec = loadSession(id);
  if (!rec) return null;
  return saveSession({ ...rec, workspaceId: normalizeWorkspaceId(workspaceId), touch: false });
}

/** Delete every chat (and agent/checkpoint side data) belonging to a workspace. */
export function deleteWorkspaceSessions(workspaceId) {
  const want = normalizeWorkspaceId(workspaceId);
  if (!want) return 0;
  let n = 0;
  for (const row of listSessions({ workspaceId: want, limit: 500 })) {
    if (deleteSession(row.id, { workspaceId: want })) n += 1;
  }
  return n;
}

/** @deprecated Prefer deleteWorkspaceSessions — kept as an alias name for older imports. */
export function rehomeSessions(workspaceId) {
  return deleteWorkspaceSessions(workspaceId);
}

function shortCwd(cwd) {
  const home = os.homedir();
  if (home && cwd && cwd.startsWith(home)) return `~${cwd.slice(home.length)}`;
  return cwd || '';
}

function when(iso) {
  const s = String(iso || '');
  if (s.length >= 16) return `${s.slice(0, 10)} ${s.slice(11, 16)}`;
  return s || '';
}

export function formatSessionList(rows, currentId, { showCwd = false } = {}) {
  if (!rows?.length) return 'Nothing saved in this scope yet.';
  const idW = 10;
  const titleCells = rows.map((row) => row.title || 'New chat');
  const titleW = Math.max(5, 'title'.length, ...titleCells.map((s) => Math.min(s.length, 48)));
  const whenCells = rows.map((row) => when(row.updatedAt));
  const whenW = Math.max(7, 'updated'.length, ...whenCells.map((s) => s.length));
  const cwdCells = showCwd ? rows.map((row) => shortCwd(row.cwd)) : [];
  const header = showCwd
    ? `  ${'#'.padStart(2)}  ${'id'.padEnd(idW)}  ${'title'.padEnd(titleW)}  ${'updated'.padEnd(whenW)}  directory`
    : `  ${'#'.padStart(2)}  ${'id'.padEnd(idW)}  ${'title'.padEnd(titleW)}  updated`;
  const body = rows.map((row, i) => {
    const mark = row.id === currentId ? '*' : ' ';
    const n = String(i + 1).padStart(2, ' ');
    const id = String(row.id).slice(0, idW).padEnd(idW, ' ');
    const title = titleCells[i].length > titleW ? `${titleCells[i].slice(0, titleW - 1)}…` : titleCells[i].padEnd(titleW);
    const updated = whenCells[i].padEnd(whenW);
    const extra = showCwd ? `  ${cwdCells[i]}` : '';
    return `${mark}${n}  ${id}  ${title}  ${updated}${extra}`;
  });
  return [...tableHeader(header), ...body].join('\n');
}
