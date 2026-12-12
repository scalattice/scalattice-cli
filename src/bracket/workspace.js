import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir } from '../config.js';
import { tableHeader } from './theme.js';

const STORE = 'bracket-workspaces.json';

function storePath() {
  return path.join(dataDir(), STORE);
}

function writeJson(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function slugId(name) {
  const s = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || `ws${Date.now().toString(36)}`;
}

function shortPath(p) {
  const home = os.homedir();
  const s = String(p || '');
  if (home && s.startsWith(home)) return `~${s.slice(home.length)}`;
  return s || '';
}

export function emptyWorkspaceStore() {
  return { activeId: null, workspaces: [] };
}

export function loadWorkspaceStore() {
  const raw = readJson(storePath());
  if (!raw) return emptyWorkspaceStore();
  const workspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces
        .filter((w) => w && w.id && w.root)
        .map((w) => ({
          id: String(w.id),
          name: String(w.name || w.id),
          root: path.resolve(String(w.root)),
          createdAt: w.createdAt || '',
          updatedAt: w.updatedAt || '',
        }))
    : [];
  const activeId = raw.activeId && workspaces.some((w) => w.id === raw.activeId) ? raw.activeId : null;
  return { activeId, workspaces };
}

export function saveWorkspaceStore(store) {
  const body = {
    activeId: store.activeId || null,
    workspaces: Array.isArray(store.workspaces) ? store.workspaces : [],
  };
  writeJson(storePath(), body);
  return body;
}

export function getActiveWorkspace(store = loadWorkspaceStore()) {
  if (!store.activeId) return null;
  return store.workspaces.find((w) => w.id === store.activeId) || null;
}

export function listWorkspaces(store = loadWorkspaceStore()) {
  return store.workspaces.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export function findWorkspace(ref, store = loadWorkspaceStore()) {
  const q = String(ref || '').trim();
  if (!q) return null;
  const lower = q.toLowerCase();
  return (
    store.workspaces.find((w) => w.id === q) ||
    store.workspaces.find((w) => String(w.name).toLowerCase() === lower) ||
    store.workspaces.find((w) => String(w.name).toLowerCase().startsWith(lower)) ||
    store.workspaces.find((w) => path.resolve(w.root) === path.resolve(q)) ||
    null
  );
}

export function addWorkspace({ name, root } = {}, store = loadWorkspaceStore()) {
  const label = String(name || '').trim();
  if (!label) throw new Error('Usage: /workspace add NAME [PATH]');
  const abs = path.resolve(root || process.cwd());
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`Not a directory: ${abs}`);
  }
  let id = slugId(label);
  if (store.workspaces.some((w) => w.id === id)) {
    id = `${id}-${Date.now().toString(36).slice(-3)}`;
  }
  if (store.workspaces.some((w) => path.resolve(w.root) === abs)) {
    throw new Error(`A workspace already points at ${shortPath(abs)}. /workspace use ${findWorkspace(abs, store)?.name || 'it'}`);
  }
  const now = new Date().toISOString();
  const rec = { id, name: label, root: abs, createdAt: now, updatedAt: now };
  store.workspaces.push(rec);
  saveWorkspaceStore(store);
  return rec;
}

export function useWorkspace(ref, store = loadWorkspaceStore()) {
  const rec = findWorkspace(ref, store);
  if (!rec) throw new Error(`No workspace "${ref}". /workspace list`);
  store.activeId = rec.id;
  rec.updatedAt = new Date().toISOString();
  saveWorkspaceStore(store);
  return rec;
}

export function exitWorkspace(store = loadWorkspaceStore()) {
  store.activeId = null;
  saveWorkspaceStore(store);
  return store;
}

export function removeWorkspace(ref, store = loadWorkspaceStore()) {
  const rec = findWorkspace(ref, store);
  if (!rec) throw new Error(`No workspace "${ref}". /workspace list`);
  store.workspaces = store.workspaces.filter((w) => w.id !== rec.id);
  if (store.activeId === rec.id) store.activeId = null;
  saveWorkspaceStore(store);
  return rec;
}

export function formatWorkspaceList(store = loadWorkspaceStore()) {
  const rows = listWorkspaces(store);
  if (!rows.length) {
    return [
      'No workspaces yet.',
      '',
      'Create one:  /workspace add NAME [PATH]',
      'Example:     /workspace add scalattice-cli',
    ].join('\n');
  }
  const nameW = Math.max(4, 'name'.length, ...rows.map((w) => String(w.name).length), 18);
  const rootCells = rows.map((w) => shortPath(w.root));
  const rootW = Math.max(9, 'directory'.length, ...rootCells.map((s) => s.length));
  const lines = ['Workspaces  (* in use)', ''];
  lines.push(...tableHeader(`  ${'name'.padEnd(nameW)}  ${'directory'.padEnd(rootW)}  id`));
  for (let i = 0; i < rows.length; i += 1) {
    const w = rows[i];
    const mark = w.id === store.activeId ? '*' : ' ';
    lines.push(`${mark} ${String(w.name).padEnd(nameW)}  ${rootCells[i].padEnd(rootW)}  ${w.id}`);
  }
  lines.push('');
  lines.push('Switch:  /workspace use NAME');
  lines.push('Leave:   /workspace exit   (back to Global)');
  lines.push('Add:     /workspace add NAME [PATH]');
  lines.push('Remove:  /workspace rm NAME   (also clears that workspace’s history)');
  return lines.join('\n');
}

export function formatWorkspaceStatus(store = loadWorkspaceStore(), { cwd } = {}) {
  const active = getActiveWorkspace(store);
  if (!active) {
    const lines = ['Workspace - Global'];
    if (cwd) lines.push(`Workspace Directory - ${shortPath(cwd)}`);
    lines.push('/workspace list · /workspace add NAME');
    return lines.join('\n');
  }
  return [
    `Workspace - ${active.name}`,
    `Workspace Directory - ${shortPath(active.root)}`,
    '/workspace exit to see Global · /workspace list',
  ].join('\n');
}

/** Normalize session membership: '' = home (non-workspaced). */
export function normalizeWorkspaceId(id) {
  const s = String(id || '').trim();
  return s || '';
}

export { shortPath as shortWorkspacePath };
