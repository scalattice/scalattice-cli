import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../config.js';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function projectMemoryPaths(cwd) {
  const root = path.join(path.resolve(cwd || '.'), '.scalattice', 'memory');
  return {
    dir: root,
    md: path.join(path.resolve(cwd || '.'), '.scalattice', 'memory.md'),
    facts: path.join(root, 'facts.json'),
  };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadDurableMemory(cwd) {
  const paths = projectMemoryPaths(cwd);
  let md = '';
  try {
    md = fs.readFileSync(paths.md, 'utf8');
  } catch {
    md = '';
  }
  const facts = readJson(paths.facts, []);
  const globalDir = path.join(configDir(), 'memory');
  let globalMd = '';
  try {
    globalMd = fs.readFileSync(path.join(globalDir, 'memory.md'), 'utf8');
  } catch {
    globalMd = '';
  }
  return { md, facts: Array.isArray(facts) ? facts : [], globalMd };
}

export function saveDurableFact(cwd, text) {
  const paths = projectMemoryPaths(cwd);
  ensureDir(paths.dir);
  const facts = readJson(paths.facts, []);
  const list = Array.isArray(facts) ? facts : [];
  list.push({ at: Date.now(), text: String(text || '').trim() });
  fs.writeFileSync(paths.facts, JSON.stringify(list.slice(-200), null, 2));
  return `saved fact #${list.length}`;
}

export function appendDurableMemoryMd(cwd, text) {
  const paths = projectMemoryPaths(cwd);
  ensureDir(path.dirname(paths.md));
  fs.appendFileSync(paths.md, `\n- ${String(text || '').trim()}\n`);
  return 'appended to .scalattice/memory.md';
}

export function formatDurableMemory(cwd) {
  const { md, facts, globalMd } = loadDurableMemory(cwd);
  const bits = [];
  if (globalMd.trim()) bits.push(`# Global memory\n${globalMd.trim()}`);
  if (md.trim()) bits.push(`# Project memory\n${md.trim()}`);
  if (facts.length) {
    bits.push(
      `# Facts\n${facts
        .slice(-20)
        .map((f) => `- ${f.text}`)
        .join('\n')}`
    );
  }
  return bits.join('\n\n');
}

export function searchDurableMemory(cwd, query) {
  const q = String(query || '').toLowerCase();
  const { md, facts, globalMd } = loadDurableMemory(cwd);
  const lines = [];
  for (const line of `${globalMd}\n${md}`.split('\n')) {
    if (q && !line.toLowerCase().includes(q)) continue;
    if (line.trim()) lines.push(line.trim());
  }
  for (const f of facts) {
    if (q && !String(f.text).toLowerCase().includes(q)) continue;
    lines.push(String(f.text));
  }
  return lines.slice(0, 40).join('\n') || '(no matches)';
}
