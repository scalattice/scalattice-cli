import { buildSystemPrompt, catalogContextTokens } from '../prompt.js';
import { runLoop } from '../loop.js';
import { TOOL_DEFS, createToolRunner } from '../tools.js';
import { loadProjectAgents, resolveAgentDef } from './defs.js';

let childSeq = 1;

const READ_ONLY = new Set([
  'read_file',
  'glob',
  'grep',
  'list_dir',
  'web_search',
  'web_fetch',
  'git_diff',
  'diagnostics',
  'todo_write',
  'await_shell',
  'list_shells',
  'memory_read',
  'memory_write',
  'memory_search',
  'memory_save',
  'publish_finding',
  'await_agents',
]);

export function createAgentRuntime({
  cwd,
  auth,
  permissions,
  todos,
  checkpoints,
  backgrounds,
  mcp,
  settings,
  catalog,
  blackboard,
  sandbox = 'off',
  maxDepth = 3,
  maxConcurrent = 4,
  onAgentEvent,
} = {}) {
  const agents = loadProjectAgents(cwd);
  const live = new Map();
  const finished = new Map();

  function toolAllowlist(def, depth) {
    const mcpTools = (mcp?.tools?.() || []).filter((t) => t?.function?.name);
    let base = [
      ...TOOL_DEFS.filter((t) => {
        const n = t.function?.name;
        if (!n) return false;
        if (n === 'delegate' || n === 'spawn_agent') return depth < maxDepth;
        return true;
      }),
      ...mcpTools,
    ];
    if (Array.isArray(def.tools) && def.tools.length) {
      const allow = new Set(def.tools.map(String));
      // Always allow finish (turn terminator) and mcp when requested.
      base = base.filter(
        (t) =>
          allow.has(t.function.name) ||
          t.function.name === 'finish' ||
          (t.function.name.startsWith('mcp__') && allow.has('mcp'))
      );
    }
    if (def.mode === 'ask') {
      base = base.filter((t) => READ_ONLY.has(t.function.name) || t.function.name.startsWith('mcp__'));
    }
    if (def.mode === 'plan') {
      base = base.filter(
        (t) =>
          !['bash', 'write_file', 'edit_file', 'kill_shell'].includes(t.function.name)
      );
    }
    return base;
  }

  async function runChild({ role, task, model, depth = 1, parentId = 'root', signal }) {
    if (depth > maxDepth) throw new Error(`Agent depth limit (${maxDepth}) reached`);
    if (live.size >= maxConcurrent) {
      throw new Error(`Too many concurrent agents (max ${maxConcurrent}). Await some first.`);
    }
    const def = resolveAgentDef(agents, role);
    const id = `agent${childSeq}`;
    childSeq += 1;
    const subModel = String(model || def.model || settings?.model || '').trim();
    const tools = toolAllowlist(def, depth);
    const runTool = createToolRunner({
      cwd: def.cwd || cwd,
      permissions,
      todos,
      signal,
      checkpoints,
      backgrounds,
      mcp,
      sandbox,
      blackboard,
      agents: {
        spawn: (args) =>
          runChild({
            role: args.role || args.agent || 'coder',
            task: args.task,
            model: args.model,
            depth: depth + 1,
            parentId: id,
            signal,
          }),
        awaitAll: (ids) => awaitAgents(ids),
        list: () => listLive(),
      },
    });

    const entry = {
      id,
      role: def.role,
      parentId,
      status: 'running',
      task: String(task || ''),
      startedAt: Date.now(),
    };
    live.set(id, entry);
    blackboard?.setAgent?.(id, entry);
    onAgentEvent?.({ type: 'start', agent: entry });

    try {
      const out = await runLoop({
        messages: [
          {
            role: 'system',
            content: [
              buildSystemPrompt({
                cwd: def.cwd || cwd,
                model: subModel,
                yolo: permissions?.yolo,
                mode: def.mode || 'agent',
              }),
              def.system ? `\n\n# Agent role: ${def.role}\n${def.system}` : '',
            ].join(''),
          },
          { role: 'user', content: String(task || '') },
        ],
        tools,
        model: subModel,
        apiUrl: auth.apiUrl,
        apiKey: auth.apiKey,
        runTool,
        maxTurns: Number(def.maxTurns) || 12,
        stream: false,
        settings: {
          ...(settings || {}),
          stream: false,
          thinking: false,
          maxContextTokens: catalogContextTokens(catalog, subModel),
        },
        signal,
      });
      const last = [...(out.messages || [])].reverse().find((m) => m.role === 'assistant');
      const text = String(last?.content || '(sub-agent finished with no text)');
      const done = { ...entry, status: 'done', endedAt: Date.now(), result: text };
      live.delete(id);
      finished.set(id, done);
      blackboard?.setAgent?.(id, done);
      onAgentEvent?.({ type: 'done', agent: done });
      return `Agent ${id} (${def.role}) finished:\n${text}`;
    } catch (err) {
      const failed = {
        ...entry,
        status: 'error',
        endedAt: Date.now(),
        error: err?.message || String(err),
      };
      live.delete(id);
      finished.set(id, failed);
      blackboard?.setAgent?.(id, failed);
      onAgentEvent?.({ type: 'error', agent: failed });
      throw err;
    }
  }

  function listLive() {
    return [...live.values(), ...finished.values()];
  }

  async function awaitAgents(ids) {
    const want = Array.isArray(ids) && ids.length ? ids.map(String) : [...live.keys()];
    const lines = [];
    for (const id of want) {
      const done = finished.get(id);
      if (done) {
        lines.push(`${id} ${done.status}: ${done.result || done.error || ''}`);
        continue;
      }
      const running = live.get(id);
      if (running) {
        // Best-effort: wait until removed from live (polled by caller after spawn returns).
        lines.push(`${id} still running: ${running.task.slice(0, 120)}`);
      } else {
        lines.push(`${id}: unknown`);
      }
    }
    return lines.join('\n') || '(no agents)';
  }

  /** Fire-and-forget style: start child without awaiting (for parallel spawn batches). */
  function spawnAsync(args, { depth = 1, signal } = {}) {
    const promise = runChild({
      role: args.role || args.agent || 'coder',
      task: args.task,
      model: args.model,
      depth,
      signal,
    });
    // Attach to map entry once id is known — runChild sets live immediately after id mint.
    return promise;
  }

  return {
    agents,
    spawn: runChild,
    spawnAsync,
    awaitAgents,
    listLive,
    maxDepth,
    maxConcurrent,
  };
}
