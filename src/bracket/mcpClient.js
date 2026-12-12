import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDir } from '../config.js';
import { createDualDecoder, encodeNdjson } from '../mcp/stdioFrame.js';

const PKG_VERSION = (() => {
  try {
    const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

const CLIENT_INFO = { name: 'scalattice-bracket', version: PKG_VERSION };
const PROTOCOL = '2024-11-05';
const DEFAULT_TIMEOUT_MS = 20_000;

function readJson(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Normalize Claude-style map or Strix-style array into { id: spec }. */
export function normalizeMcpServers(parsed) {
  const servers = {};
  if (!parsed) return servers;
  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const id = String(entry.name || entry.id || '').trim();
      if (!id) continue;
      servers[id] = entry;
    }
    return servers;
  }
  const map = parsed.mcpServers || parsed.servers || parsed;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return servers;
  for (const [id, spec] of Object.entries(map)) {
    if (!spec || typeof spec !== 'object') continue;
    servers[String(id)] = spec;
  }
  return servers;
}

/** Claude-style mcpServers map from user config and the workspace. */
export function loadMcpConfig(cwd) {
  const files = [
    path.join(configDir(), 'mcp.json'),
    path.join(path.resolve(cwd || '.'), '.scalattice', 'mcp.json'),
  ];
  const servers = {};
  for (const file of files) {
    Object.assign(servers, normalizeMcpServers(readJson(file)));
  }
  return servers;
}

export function inferTransport(spec) {
  const t = String(spec?.transport || '').trim().toLowerCase();
  if (t === 'stdio' || t === 'http' || t === 'sse') return t;
  if (spec?.url || spec?.serverUrl) return t === 'sse' ? 'sse' : 'http';
  if (spec?.command) return 'stdio';
  return 'stdio';
}

function authHeaders(spec) {
  const headers = {};
  if (spec?.headers && typeof spec.headers === 'object') {
    for (const [k, v] of Object.entries(spec.headers)) {
      if (v == null) continue;
      headers[String(k)] = String(v);
    }
  }
  const auth = spec?.auth;
  if (auth && typeof auth === 'object') {
    const kind = String(auth.kind || auth.type || '').toLowerCase();
    const token = auth.token || auth.value || auth.apiKey;
    if (token && (kind === 'bearer' || kind === 'token' || !kind)) {
      headers.Authorization = `Bearer ${token}`;
    } else if (token && kind === 'header' && auth.header) {
      headers[String(auth.header)] = String(token);
    }
  }
  return headers;
}

function allowTool(spec, toolName) {
  const list = spec?.allowed_tools || spec?.allowedTools;
  if (!Array.isArray(list) || !list.length) return true;
  return list.map(String).includes(String(toolName));
}

function filterTools(spec, tools) {
  return (tools || []).filter((t) => allowTool(spec, t.name));
}

function withTimeout(promise, ms, label) {
  const limit = Math.max(1000, Number(ms) || DEFAULT_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), limit);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function createStdioSession(id, spec) {
  const command = String(spec.command || '').trim();
  if (!command) throw new Error(`MCP ${id}: command is required for stdio`);
  const args = Array.isArray(spec.args) ? spec.args.map(String) : [];
  const env = { ...process.env, ...(spec.env || {}) };
  const child = spawn(command, args, {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: false,
  });
  const pending = new Map();
  let nextId = 1;
  let tools = [];

  const decoder = createDualDecoder((msg) => {
    if (msg?.id == null) return;
    const wait = pending.get(msg.id);
    if (!wait) return;
    pending.delete(msg.id);
    if (msg.error) wait.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else wait.resolve(msg.result);
  });

  child.stdout?.on('data', (chunk) => decoder.push(chunk));
  child.on('error', (err) => {
    for (const wait of pending.values()) wait.reject(err);
    pending.clear();
  });

  function write(msg) {
    child.stdin.write(encodeNdjson(msg));
  }

  function request(method, params) {
    const rid = nextId;
    nextId += 1;
    return withTimeout(
      new Promise((resolve, reject) => {
        pending.set(rid, { resolve, reject });
        write({ jsonrpc: '2.0', id: rid, method, params });
      }),
      spec.timeoutMs,
      `MCP ${id} timeout: ${method}`
    );
  }

  return {
    id,
    transport: 'stdio',
    child,
    async start() {
      await request('initialize', {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      });
      write({ jsonrpc: '2.0', method: 'notifications/initialized' });
      const listed = await listAllTools((cursor) => request('tools/list', cursor ? { cursor } : {}));
      tools = filterTools(spec, listed);
      return tools;
    },
    list() {
      return tools;
    },
    async call(name, args) {
      return request('tools/call', { name, arguments: args || {} });
    },
    stop() {
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    },
  };
}

async function listAllTools(listOnce) {
  const out = [];
  let cursor;
  for (let i = 0; i < 50; i += 1) {
    const listed = await listOnce(cursor);
    const batch = Array.isArray(listed?.tools) ? listed.tools : [];
    out.push(...batch);
    cursor = listed?.nextCursor;
    if (!cursor) break;
  }
  return out;
}

function parseSseBlocks(text) {
  const events = [];
  const blocks = String(text || '').split(/\n\n+/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of block.split(/\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    const data = dataLines.join('\n');
    if (!data) continue;
    events.push({ event, data });
  }
  return events;
}

function jsonRpcFromSseText(text) {
  const events = parseSseBlocks(text);
  for (const ev of events) {
    try {
      const msg = JSON.parse(ev.data);
      if (msg && (msg.result !== undefined || msg.error || msg.method)) return msg;
    } catch {
      /* continue */
    }
  }
  try {
    return JSON.parse(String(text || '').trim());
  } catch {
    return null;
  }
}

function createHttpSession(id, spec, { sse = false } = {}) {
  const baseUrl = String(spec.url || spec.serverUrl || '').trim();
  if (!baseUrl) throw new Error(`MCP ${id}: url is required for ${sse ? 'sse' : 'http'}`);
  const headers = {
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    ...authHeaders(spec),
  };
  let sessionId = '';
  let nextId = 1;
  let tools = [];
  let messageUrl = baseUrl;

  async function postRpc(body, { notification = false } = {}) {
    const reqHeaders = { ...headers };
    if (sessionId) reqHeaders['Mcp-Session-Id'] = sessionId;
    const res = await fetch(messageUrl, {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify(body),
    });
    const sid = res.headers.get('mcp-session-id') || res.headers.get('Mcp-Session-Id');
    if (sid) sessionId = sid;
    if (notification) {
      if (!res.ok && res.status !== 202) {
        const t = await res.text().catch(() => '');
        throw new Error(`MCP ${id} notify failed: HTTP ${res.status} ${t.slice(0, 200)}`);
      }
      return null;
    }
    const ctype = String(res.headers.get('content-type') || '');
    const text = await res.text();
    if (!res.ok) throw new Error(`MCP ${id}: HTTP ${res.status} ${text.slice(0, 200)}`);
    let msg = null;
    if (ctype.includes('text/event-stream') || text.includes('event:') || text.includes('data:')) {
      msg = jsonRpcFromSseText(text);
    } else {
      try {
        msg = JSON.parse(text);
      } catch {
        msg = jsonRpcFromSseText(text);
      }
    }
    if (!msg) throw new Error(`MCP ${id}: empty or unparseable response`);
    if (msg.error) throw new Error(msg.error.message || JSON.stringify(msg.error));
    return msg.result;
  }

  async function request(method, params) {
    const rid = nextId;
    nextId += 1;
    return withTimeout(
      postRpc({ jsonrpc: '2.0', id: rid, method, params }),
      spec.timeoutMs,
      `MCP ${id} timeout: ${method}`
    );
  }

  return {
    id,
    transport: sse ? 'sse' : 'http',
    async start() {
      if (sse) {
        // Legacy SSE: GET establish + POST to message endpoint advertised by server.
        // Many servers accept JSON-RPC POSTs on the same base URL; try initialize there.
        const initUrl = baseUrl.replace(/\/$/, '');
        messageUrl = /\/sse$/i.test(initUrl) ? initUrl.replace(/\/sse$/i, '/message') : initUrl;
        try {
          await request('initialize', {
            protocolVersion: PROTOCOL,
            capabilities: {},
            clientInfo: CLIENT_INFO,
          });
        } catch {
          messageUrl = initUrl;
          await request('initialize', {
            protocolVersion: PROTOCOL,
            capabilities: {},
            clientInfo: CLIENT_INFO,
          });
        }
      } else {
        messageUrl = baseUrl;
        await request('initialize', {
          protocolVersion: PROTOCOL,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        });
      }
      await postRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, { notification: true }).catch(() => {});
      const listed = await listAllTools((cursor) => request('tools/list', cursor ? { cursor } : {}));
      tools = filterTools(spec, listed);
      return tools;
    },
    list() {
      return tools;
    },
    async call(name, args) {
      return request('tools/call', { name, arguments: args || {} });
    },
    stop() {
      sessionId = '';
    },
  };
}

function createSession(id, spec) {
  const transport = inferTransport(spec);
  if (transport === 'http') return createHttpSession(id, spec, { sse: false });
  if (transport === 'sse') return createHttpSession(id, spec, { sse: true });
  return createStdioSession(id, spec);
}

function sanitizeId(s) {
  return String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'server';
}

export function mcpToolName(serverId, toolName) {
  return `mcp__${sanitizeId(serverId)}__${sanitizeId(toolName)}`;
}

export function parseMcpToolName(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(name || ''));
  if (!m) return null;
  return { serverId: m[1], tool: m[2] };
}

export function isMcpToolName(name) {
  return /^mcp__/.test(String(name || ''));
}

export function mcpToOpenAiTools(serverId, tools) {
  return (tools || []).map((t) => ({
    type: 'function',
    function: {
      name: mcpToolName(serverId, t.name),
      description: `[MCP ${serverId}] ${t.description || t.name}`,
      parameters: t.inputSchema || { type: 'object', properties: {} },
    },
  }));
}

export function formatMcpCallResult(result) {
  if (result == null) return '(empty MCP result)';
  if (typeof result === 'string') return result;
  const bits = [];
  if (result.isError) bits.push('MCP error');
  for (const part of result.content || []) {
    if (part?.type === 'text') bits.push(String(part.text || ''));
    else if (part?.text) bits.push(String(part.text));
  }
  if (!bits.length) {
    try {
      return JSON.stringify(result, null, 2);
    } catch {
      return String(result);
    }
  }
  return bits.join('\n');
}

export function createMcpPool({ cwd } = {}) {
  const specs = loadMcpConfig(cwd);
  const sessions = new Map();
  const aliases = new Map();
  let openaiTools = [];

  return {
    specs,
    tools() {
      return openaiTools;
    },
    async start() {
      openaiTools = [];
      aliases.clear();
      for (const [id, spec] of Object.entries(specs)) {
        try {
          const session = createSession(id, spec);
          await session.start();
          sessions.set(id, session);
          for (const t of session.list()) {
            const openaiName = mcpToolName(id, t.name);
            aliases.set(openaiName, { serverId: id, tool: t.name });
            openaiTools.push(...mcpToOpenAiTools(id, [t]));
          }
        } catch (err) {
          const offline = mcpToolName(id, 'offline');
          aliases.set(offline, { serverId: id, tool: 'offline' });
          openaiTools.push({
            type: 'function',
            function: {
              name: offline,
              description: `MCP server ${id} failed to start: ${err.message}`,
              parameters: { type: 'object', properties: {} },
            },
          });
        }
      }
      return openaiTools;
    },
    async call(name, args) {
      const mapped = aliases.get(name) || parseMcpToolName(name);
      if (!mapped) throw new Error(`Not an MCP tool: ${name}`);
      const session = sessions.get(mapped.serverId);
      if (!session) throw new Error(`MCP server not running: ${mapped.serverId}`);
      if (mapped.tool === 'offline') throw new Error(`MCP server ${mapped.serverId} is offline`);
      const result = await session.call(mapped.tool, args);
      return formatMcpCallResult(result);
    },
    describe() {
      const ids = Object.keys(specs);
      if (!ids.length) {
        return 'No MCP servers. Add ~/.config/scalattice/mcp.json or .scalattice/mcp.json (stdio command or remote url).';
      }
      return ids
        .map((id) => {
          const session = sessions.get(id);
          const n = session?.list?.().length || 0;
          const transport = inferTransport(specs[id]);
          return `${id}  ${transport}  ${n} tool${n === 1 ? '' : 's'}${session ? '' : '  (not started)'}`;
        })
        .join('\n');
    },
    stop() {
      for (const session of sessions.values()) session.stop();
      sessions.clear();
    },
  };
}
