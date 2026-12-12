import fs from 'node:fs';
import path from 'node:path';

export const BUILTIN_AGENTS = {
  orchestrator: {
    id: 'orchestrator',
    role: 'orchestrator',
    mode: 'agent',
    system:
      'You coordinate other agents. Break work into focused spawn_agent tasks, await them, then synthesize. Prefer parallel research; keep writes in one agent when possible.',
    maxTurns: 24,
  },
  coder: {
    id: 'coder',
    role: 'coder',
    mode: 'agent',
    system:
      'You implement code changes. Read before writing. Prefer edit_file over full rewrites. Run tests when available. Do not spawn further agents unless necessary.',
    maxTurns: 16,
  },
  researcher: {
    id: 'researcher',
    role: 'researcher',
    mode: 'plan',
    system:
      'You investigate the codebase and report findings. Prefer read_file, grep, glob, web_search. Do not write files or run destructive shell commands.',
    maxTurns: 12,
    tools: [
      'read_file',
      'glob',
      'grep',
      'list_dir',
      'web_search',
      'web_fetch',
      'git_diff',
      'diagnostics',
      'memory_read',
      'memory_write',
      'publish_finding',
    ],
  },
  reviewer: {
    id: 'reviewer',
    role: 'reviewer',
    mode: 'ask',
    system:
      'You review changes and report risks, bugs, and gaps. Read-only. Be concrete and cite file paths.',
    maxTurns: 10,
    tools: [
      'read_file',
      'glob',
      'grep',
      'list_dir',
      'git_diff',
      'diagnostics',
      'memory_read',
      'publish_finding',
    ],
  },
};

export function loadProjectAgents(cwd) {
  const dir = path.join(path.resolve(cwd || '.'), '.scalattice', 'agents');
  const out = { ...BUILTIN_AGENTS };
  let entries = [];
  try {
    entries = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return out;
  }
  for (const name of entries) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (!raw || typeof raw !== 'object') continue;
      const id = String(raw.id || name.replace(/\.json$/i, '')).trim();
      if (!id) continue;
      out[id] = {
        ...BUILTIN_AGENTS[id],
        ...raw,
        id,
        role: String(raw.role || id),
        mode: ['ask', 'plan', 'agent'].includes(raw.mode) ? raw.mode : 'agent',
      };
    } catch {
      /* skip bad file */
    }
  }
  return out;
}

export function resolveAgentDef(agents, roleOrId) {
  const key = String(roleOrId || 'coder').trim();
  if (agents[key]) return agents[key];
  const hit = Object.values(agents).find((a) => a.role === key);
  return hit || agents.coder || BUILTIN_AGENTS.coder;
}
