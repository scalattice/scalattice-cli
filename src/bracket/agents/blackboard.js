import fs from 'node:fs';
import path from 'node:path';

export function createBlackboard({ sessionDir } = {}) {
  const state = {
    notes: [],
    findings: [],
    agents: {},
  };

  function persist() {
    if (!sessionDir) return;
    try {
      fs.mkdirSync(sessionDir, { recursive: true });
      fs.writeFileSync(path.join(sessionDir, 'blackboard.json'), JSON.stringify(state, null, 2));
    } catch {
      /* ignore */
    }
  }

  function load() {
    if (!sessionDir) return;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(sessionDir, 'blackboard.json'), 'utf8'));
      if (raw && typeof raw === 'object') {
        state.notes = Array.isArray(raw.notes) ? raw.notes : [];
        state.findings = Array.isArray(raw.findings) ? raw.findings : [];
        state.agents = raw.agents && typeof raw.agents === 'object' ? raw.agents : {};
      }
    } catch {
      /* ignore */
    }
  }

  load();

  return {
    read(key) {
      if (!key) return JSON.stringify(state, null, 2);
      if (key === 'notes') return JSON.stringify(state.notes, null, 2);
      if (key === 'findings') return JSON.stringify(state.findings, null, 2);
      if (key === 'agents') return JSON.stringify(state.agents, null, 2);
      return JSON.stringify(state[key] ?? null, null, 2);
    },
    write(key, value) {
      const k = String(key || 'notes');
      if (k === 'notes') {
        state.notes.push({ at: Date.now(), text: String(value || '') });
      } else if (k === 'findings') {
        state.findings.push({ at: Date.now(), text: String(value || '') });
      } else {
        state[k] = value;
      }
      persist();
      return `ok (${k})`;
    },
    publishFinding(text, meta = {}) {
      state.findings.push({ at: Date.now(), text: String(text || ''), ...meta });
      persist();
      return `published finding #${state.findings.length}`;
    },
    setAgent(id, patch) {
      state.agents[id] = { ...(state.agents[id] || {}), ...patch, id };
      persist();
    },
    listAgents() {
      return Object.values(state.agents);
    },
    snapshot() {
      return structuredClone(state);
    },
  };
}
