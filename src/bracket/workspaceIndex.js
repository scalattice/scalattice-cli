import fs from 'node:fs';
import path from 'node:path';
import { IGNORE_DIRS, walkFiles } from './paths.js';

function loadGitignore(cwd) {
  const extra = new Set();
  try {
    const text = fs.readFileSync(path.join(cwd, '.gitignore'), 'utf8');
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const name = t.replace(/^\//, '').replace(/\/$/, '');
      if (name && !name.includes('*')) extra.add(name);
    }
  } catch {
    /* optional */
  }
  return extra;
}

/**
 * Lightweight workspace catalog for the router / prompts.
 * No native deps — file paths + short hints from headings / exports.
 */
export function buildWorkspaceIndex(cwd, { maxFiles = 400 } = {}) {
  const root = path.resolve(cwd || '.');
  const gitignore = loadGitignore(root);
  const files = walkFiles(root, { maxFiles: maxFiles * 2 });
  const entries = [];
  for (const abs of files) {
    const rel = path.relative(root, abs).replace(/\\/g, '/');
    if (!rel || rel.startsWith('..')) continue;
    const top = rel.split('/')[0];
    if (IGNORE_DIRS.has(top) || gitignore.has(top)) continue;
    let hint = '';
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > 200_000) {
        entries.push({ path: rel, hint: '' });
        continue;
      }
      const head = fs.readFileSync(abs, 'utf8').slice(0, 2500);
      const md = /^#\s+(.+)$/m.exec(head);
      const exp = /export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const)\s+(\w+)/.exec(head);
      hint = (md?.[1] || exp?.[1] || '').trim().slice(0, 80);
    } catch {
      hint = '';
    }
    entries.push({ path: rel, hint });
    if (entries.length >= maxFiles) break;
  }
  return { root, at: Date.now(), files: entries };
}

export function formatIndexSnippet(index, { limit = 40, query = '' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  let files = index?.files || [];
  if (q) {
    files = files.filter((f) => f.path.toLowerCase().includes(q) || String(f.hint).toLowerCase().includes(q));
  }
  return files
    .slice(0, limit)
    .map((f) => (f.hint ? `${f.path} — ${f.hint}` : f.path))
    .join('\n');
}

export function createWorkspaceIndex(cwd) {
  let cache = null;
  return {
    rebuild() {
      cache = buildWorkspaceIndex(cwd);
      return cache;
    },
    get() {
      if (!cache) cache = buildWorkspaceIndex(cwd);
      return cache;
    },
    snippet(opts) {
      return formatIndexSnippet(this.get(), opts);
    },
  };
}
