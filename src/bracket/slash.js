import { tableHeader } from './theme.js';

const ALIAS = {
  streaming: 'stream',
  thinking: 'think',
  models: 'model',
  setting: 'settings',
  provider: 'api',
  providers: 'api',
  key: 'api',
  keys: 'api',
  quit: 'exit',
  chats: 'chat',
  history: 'chat',
  conversations: 'chat',
  convos: 'chat',
  ws: 'workspace',
  workspaces: 'workspace',
  resume: 'chat',
  open: 'chat',
  newchat: 'new',
  renamechat: 'rename',
  forget: 'delete',
  rm: 'delete',
  auto: 'mode',
  plan: 'mode',
  ask: 'mode',
  agent: 'mode',
};

export const SLASH = {
  help: {
    usage: '/help [command]',
    summary: 'List commands, or explain one',
    detail:
      'Bare /help lists every slash command with a one-line summary.\n' +
      'Name one to get usage, the current value, and what it changes.\n' +
      'Examples: /help stream   /help region   /help settings',
  },
  exit: {
    usage: '/exit',
    summary: 'Leave Bracket',
    detail: 'Saves this session, restores the terminal, and leaves the CLI. /quit does the same.',
  },
  chat: {
    usage: '/chat [list|new|n|id|rename|move|rm]',
    summary: 'List, open, or manage a chat in this scope',
    detail:
      'Scope: Global = no workspace; inside a workspace = that workspace only.\n' +
      'The right-hand explorer matches this list.\n' +
      '/chat list                 show this scope (same as bare /chat)\n' +
      '/chat new                  start a blank chat here\n' +
      '/chat 2                    open row 2 from the list\n' +
      '/chat <id|title>           open by id prefix or title fragment\n' +
      '/chat rename [n|id] TITLE  rename the current or a listed chat\n' +
      '/chat move [n|id] DEST     move to a workspace name, or global\n' +
      '/chat rm [n|id|title]      delete one chat (omit = current)\n' +
      '/chat rm all               clear every chat in this scope\n' +
      'Also: /rename, /delete, /new.',
  },
  workspace: {
    usage: '/workspace [list|use|exit|add|rm|here|move]',
    summary: 'Named workspaces with their own history',
    detail:
      'Global has no named workspace. Entering a workspace hides Global history\n' +
      'and shows only that workspace. Tools run in the workspace root path.\n' +
      '/workspace                 show Workspace - / Workspace Directory -\n' +
      '/workspace list            list workspaces\n' +
      '/workspace use NAME        enter a workspace\n' +
      '/workspace exit            leave workspace → Global\n' +
      '/workspace add NAME [PATH] create a workspace (PATH defaults to cwd)\n' +
      '/workspace here            add+use a workspace for the current directory\n' +
      '/workspace move            move the current chat into the active workspace\n' +
      '/workspace move global     move the current chat back to Global\n' +
      '/workspace rm [NAME]       remove a workspace and its history (omit NAME = active)\n' +
      'The model may recommend a workspace when a project deserves its own shelf.',
  },
  rename: {
    usage: '/rename [n|id] [title]',
    summary: 'Rename the current chat (or one in this scope)',
    detail:
      'Bare /rename shows the current title.\n' +
      '/rename My title            rename the current chat\n' +
      '/rename 2 My title          rename list row 2\n' +
      'Same as /chat rename.',
  },
  delete: {
    usage: '/delete [n|id|all]',
    summary: 'Delete a chat in this workspace scope',
    detail:
      'No argument deletes the current chat and opens a blank one.\n' +
      'Pass a list number, id, or title fragment to delete that one.\n' +
      '/delete all clears this scope.\n' +
      'Same as /chat rm. /forget still works as an alias.',
  },
  compact: {
    usage: '/compact',
    summary: 'Shrink earlier turns to free context',
    detail: 'Keeps recent messages and a short summary of the rest.',
  },
  'terminal-setup': {
    usage: '/terminal-setup',
    summary: 'Map Shift+Enter to newline (Cursor / VS Code)',
    detail:
      'Enter sends your message. Shift+Enter and Ctrl+J insert a newline.\n' +
      'In Cursor or VS Code, Shift+Enter often needs a one-time keybinding.\n' +
      '/terminal-setup writes that binding (same idea as Claude Code).\n' +
      'Reload the window afterward. Ctrl+J works in every terminal with no setup.',
  },
  voice: {
    usage: '/voice [hold|tap|off]',
    summary: 'Dictate prompts with the microphone',
    detail:
      'Claude Code / Codex style dictation.\n' +
      '/voice or /voice hold: hold Space to record, release to insert text.\n' +
      '/voice tap: tap Space to start, tap again to insert and send (≥3 words).\n' +
      '/voice off: disable.\n' +
      'Needs sox/ffmpeg/arecord locally. Transcription uses OpenAI-compatible\n' +
      '/v1/audio/transcriptions when your endpoint provides it, else local whisper.\n' +
      'Also: Ctrl+V / Alt+V pastes a clipboard screenshot; drag-drop attaches image paths.',
  },
  model: {
    usage: '/model [id|auto]',
    summary: 'Pin a catalog model, or auto-pick each turn',
    detail:
      'No argument lists ids the inference API returned.\n' +
      '/model auto (default): an advisor (the smallest chat model in the catalog) classifies\n' +
      'talk vs create and picks a model for that message. Greetings use a small chat model;\n' +
      'edits prefer a coder if the catalog has one.\n' +
      'Pass an id to pin it: /model qwen-3-32b\n' +
      'Pinned models stay until you /model auto again.',
  },
  yolo: {
    usage: '/yolo [on|off]',
    summary: 'Skip approval prompts for shell and writes',
    detail:
      'Off (default): Bracket asks before bash, write, and edit.\n' +
      'On: those tools run without asking. Same as --yolo on the command line.\n' +
      'Bare /yolo toggles.',
  },
  credits: {
    usage: '/credits',
    summary: 'Wallet and model grants',
    detail: 'Prints the same billing snapshot as scalattice credits.',
  },
  whoami: {
    usage: '/whoami',
    summary: 'CLI version and inference key in use',
    detail:
      'Shows CLI version, API URL, and the inference key source (env / bracket.key).\n' +
      'Does not dump Cloud login/session — that is scalattice whoami outside Bracket.\n' +
      'Keys: /api key',
  },
  api: {
    usage: '/api [list|add|use|rm|key …]',
    summary: 'Inference endpoints and API keys',
    detail:
      'Bare /api lists endpoints. Scalattice is builtin and cannot be removed.\n' +
      '/api use NAME                 switch endpoint (and its model)\n' +
      '/api add NAME URL             add an OpenAI-compatible endpoint\n' +
      '/api rm NAME                  delete a custom endpoint (not Scalattice)\n' +
      '/api url URL                  change the URL of the active custom endpoint\n' +
      '/api key                      show key source + last four (never the full secret)\n' +
      '/api key set SECRET           save a key for the active endpoint\n' +
      '/api key new                  mint a Scalattice key (needs CLI login)\n' +
      '/api key roll | revoke        rotate or revoke the Cloud key\n' +
      'Stored at ~/.config/scalattice/bracket.key (mode 0600).\n' +
      '/provider and /key still work as aliases. Same as: scalattice bracket api …',
  },
  settings: {
    usage: '/settings',
    summary: 'Show labeled inference options',
    detail:
      'Stream, thinking, region, vet, and security, each with its current value\n' +
      'and a short explanation. Change them with the matching slash command.\n' +
      'Includes /model auto and /mode auto|ask|plan|agent.\n' +
      'The banner line is a compact reminder of the same fields.',
  },
  stream: {
    usage: '/stream [on|off]',
    summary: 'Tokens as they arrive (default on)',
    detail:
      'On: the API streams tokens. That requires vet 1 and security tier1;\n' +
      'Bracket sets those headers for you.\n' +
      'Off: wait for the full completion. Needed for vet 2-3 or tier2.5.\n' +
      'Bare /stream toggles.',
  },
  think: {
    usage: '/think [on|off]',
    summary: 'Ask the model to plan before answering (default on)',
    detail:
      'On: Bracket requests thinking. Plans show in a muted gutter, then the answer.\n' +
      'Off: skip that planning pass when the model honors the toggle.\n' +
      'Bare /think toggles.',
  },
  region: {
    usage: '/region [auto|us|eu|ap]',
    summary: 'Where the job may run',
    detail:
      'auto  any region with capacity (default)\n' +
      'us    United States\n' +
      'eu    Europe\n' +
      'ap    Asia-Pacific\n' +
      'Sent as body.scalattice.region (OpenAI extra_body). No argument shows this help and the current value.',
  },
  vet: {
    usage: '/vet [1|2|3]',
    summary: 'How many replica checks before return',
    detail:
      '1  one check (required for streaming)\n' +
      '2  two checks (turns streaming off)\n' +
      '3  three checks (turns streaming off)\n' +
      'Sent as body.scalattice.vetReplicas. Higher values cost more. No argument shows help.',
  },
  security: {
    usage: '/security [tier1|tier2.5]',
    summary: 'Routing security policy',
    detail:
      'tier1    standard routing (required for streaming)\n' +
      'tier2.5  stricter policy (turns streaming off)\n' +
      'Sent as body.scalattice.security. No argument shows this help and the current value.',
  },
  tools: {
    usage: '/tools',
    summary: 'List tools the model can call',
    detail: 'Shows bash, read_file, edit_file, web_search, git_diff, diagnostics, MCP tools, and the rest. Ask in the chat; Bracket runs them.',
  },
  mode: {
    usage: '/mode [auto|ask|plan|agent]',
    summary: 'How this chat may use tools (default auto)',
    detail:
      'auto   advisor picks ask vs plan vs agent each turn (default)\n' +
      'ask    answer only, no tools\n' +
      'plan   read-only tools; propose a plan. Say yes in the chat to execute\n' +
      'agent  full tools: edits and shell\n' +
      'Bare /mode shows this help and the current value.\n' +
      '/ask /plan /agent /auto still work as shortcuts.',
  },
  router: {
    usage: '/router [on|off]',
    summary: 'Per-turn advisor for model, tools, and files (default on)',
    detail:
      'On (default): the smallest chat model in the live catalog advises each turn.\n' +
      'It classifies talk vs create, then picks a model, tools, and a few files.\n' +
      '/model auto lets that pick change the main model. /model ID pins the main model.\n' +
      'Off: current model and the full tool list. Bare /router toggles.',
  },
  rewind: {
    usage: '/rewind',
    summary: 'Undo the last file edits in this chat',
    detail: 'Restores files from the last write_file/edit_file checkpoint. /checkpoints lists them.',
  },
  checkpoints: {
    usage: '/checkpoints',
    summary: 'List file rewind points for this chat',
    detail: 'Each write or edit snapshots the previous contents. /rewind pops the latest.',
  },
  mcp: {
    usage: '/mcp',
    summary: 'MCP servers Bracket can call',
    detail:
      'Bracket loads MCP servers from ~/.config/scalattice/mcp.json or .scalattice/mcp.json\n' +
      '(stdio command or remote url) and can call their tools during a turn.',
  },
  agents: {
    usage: '/agents',
    summary: 'List agents for this conversation',
    detail:
      'Shows spawn_agent workers and shared findings for this chat.\n' +
      'A chat can spawn agents to do work for it; an agent can also keep running on its own task.\n' +
      'Builtin roles: orchestrator, coder, researcher, reviewer. Add .scalattice/agents/*.json for custom roles.',
  },
  skills: {
    usage: '/skills',
    summary: 'List project and user skills',
    detail:
      'Markdown files in .scalattice/skills/ and ~/.config/scalattice/skills/.\n' +
      'The advisor may attach a matching skill to the main model.',
  },
};

export function canonSlash(name) {
  const key = String(name || '')
    .trim()
    .replace(/^\//, '')
    .toLowerCase();
  return ALIAS[key] || key;
}

function currentValue(name, settings = {}) {
  const s = settings || {};
  switch (name) {
    case 'stream':
      return s.stream === false ? 'off' : 'on';
    case 'think':
      return s.thinking === false ? 'off' : 'on';
    case 'region':
      return s.region || 'auto';
    case 'vet':
      return String(s.stream === false ? s.vet || 1 : 1);
    case 'security':
      return s.stream === false ? s.security || 'tier1' : 'tier1';
    case 'model':
      return s.modelPinned ? s.model || 'pinned' : 'auto';
    case 'yolo':
      return s.yolo ? 'on' : 'off';
    case 'router':
      return s.router === false ? 'off' : 'on';
    case 'mode':
      return s.modePinned ? s.agentMode || 'agent' : 'auto';
    case 'api':
    case 'provider':
      return s.provider || s.providerId || 'scalattice';
    default:
      return '';
  }
}

export function slashIndex() {
  const names = Object.keys(SLASH);
  const rows = names.map((n) => [SLASH[n].usage, SLASH[n].summary]);
  const width = Math.max('command'.length, ...rows.map((r) => r[0].length));
  return [
    'Slash commands. /help <name> explains one.',
    '',
    ...tableHeader(`${'command'.padEnd(width)}  description`),
    ...rows.map(([usage, summary]) => `${usage.padEnd(width)}  ${summary}`),
  ].join('\n');
}

/** True when a help line is an option/form row (value or /cmd … description). */
export function isHelpOptionLine(line) {
  const s = String(line || '');
  if (!s.trim() || /^\s/.test(s)) return false;
  // "/chat rename …  description" (2+ spaces)
  if (/^\/\S.*\s{2,}\S/.test(s)) return true;
  // "auto  description" / "tier2.5  …" (lowercase/value token, 2+ spaces)
  if (/^[a-z0-9][\w.|<>\-]*\s{2,}\S/.test(s)) return true;
  // "/voice hold: …" or "auto: …" — not prose like "Also: …"
  if (/^\/\S[^:]{0,80}:\s+\S/.test(s)) return true;
  if (/^[a-z0-9][\w.|<>\-]*:\s+\S/.test(s)) return true;
  return false;
}

export function splitHelpOptionLine(line) {
  const s = String(line || '').trim();
  const spaced = /^(.+?)\s{2,}(.+)$/.exec(s);
  if (spaced) return [spaced[1].trim(), spaced[2].trim()];
  const colon = /^(?:\/\S[^:]{0,80}|[a-z0-9][\w.|<>\-]*)\s*:\s+(.+)$/.exec(s);
  if (colon) {
    const left = s.slice(0, s.indexOf(':')).trim();
    return [left, colon[1].trim()];
  }
  return [s, ''];
}

export function formatHelpOptionsTable(rows) {
  const list = (rows || []).map((r) => [String(r[0] || ''), String(r[1] || '')]);
  if (!list.length) return [];
  const optW = Math.max('option'.length, ...list.map((r) => r[0].length));
  return [
    ...tableHeader(`${'option'.padEnd(optW)}  description`),
    ...list.map(([opt, desc]) => `${opt.padEnd(optW)}  ${desc}`),
  ];
}

/** Turn free-form detail into prose + option tables (consecutive option lines). */
export function formatHelpDetail(detail) {
  const raw = String(detail || '').split('\n');
  const out = [];
  let i = 0;
  while (i < raw.length) {
    if (!isHelpOptionLine(raw[i])) {
      out.push(raw[i]);
      i += 1;
      continue;
    }
    const rows = [];
    while (i < raw.length && isHelpOptionLine(raw[i])) {
      rows.push(splitHelpOptionLine(raw[i]));
      i += 1;
    }
    if (out.length && out[out.length - 1] !== '') out.push('');
    out.push(...formatHelpOptionsTable(rows));
    if (i < raw.length && raw[i] !== '') out.push('');
  }
  return out;
}

export function slashHelp(name, settings = {}) {
  const key = canonSlash(name);
  if (!key) return slashIndex();
  const d = SLASH[key];
  if (!d) {
    const known = Object.keys(SLASH)
      .map((n) => `/${n}`)
      .join('  ');
    return `No help for /${String(name || '').replace(/^\//, '')}. Try /help.\n${known}`;
  }
  const cur = currentValue(key, settings);
  const lines = [d.usage, ''];
  if (cur) lines.push(`Now: ${cur}`, '');
  lines.push(...formatHelpDetail(d.detail));
  return lines.join('\n');
}

export function settingsBlock(settings = {}) {
  const s = settings || {};
  const stream = s.stream !== false;
  const rows = [
    ['Stream', stream ? 'on' : 'off', 'Tokens as they arrive. Needs vet 1 and tier1.'],
    [
      'Thinking',
      s.thinking === false ? 'off' : 'on',
      'Model plans first; shown as a muted think block.',
    ],
    ['Region', s.region || 'auto', 'Where to run: auto, us, eu, ap.'],
    [
      'Vet',
      String(stream ? 1 : s.vet || 1),
      'Replica checks (1-3). Above 1 turns streaming off.',
    ],
    [
      'Security',
      stream ? 'tier1' : s.security || 'tier1',
      'tier1 standard. tier2.5 stricter; turns streaming off.',
    ],
    ['Router', s.router === false ? 'off' : 'on', 'Advisor (smallest chat in the catalog) may pick tools/files.'],
    [
      'Model',
      s.modelPinned ? 'pin' : 'auto',
      'auto: pick a catalog model each turn (talk vs create). /model ID pins.',
    ],
    ['Mode', s.modePinned ? s.agentMode || 'agent' : 'auto', 'auto: advisor picks. ask / plan / agent pin. /mode auto to unpin.'],
  ];
  const titleW = Math.max('setting'.length, ...rows.map((r) => r[0].length));
  const valueW = Math.max('value'.length, ...rows.map((r) => String(r[1]).length));
  return [
    'Inference settings',
    '',
    ...tableHeader(`${'setting'.padEnd(titleW)}  ${'value'.padEnd(valueW)}  description`),
    ...rows.map(
      ([title, value, blurb]) =>
        `${title.padEnd(titleW)}  ${String(value).padEnd(valueW)}  ${blurb}`
    ),
    '',
    'Change with /stream /think /region /vet /security /router /mode.  /help stream for one.',
  ].join('\n');
}

export function settingNote(title, value, detail = '') {
  const head = `${title}: ${value}`;
  return detail ? `${head}\n${detail}` : head;
}

function commonPrefix(items) {
  if (!items.length) return '';
  let prefix = String(items[0]);
  for (const item of items) {
    const s = String(item);
    let i = 0;
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i += 1;
    prefix = prefix.slice(0, i);
    if (!prefix) break;
  }
  return prefix;
}

/** Shortcuts kept out of /help but still typed and completed. */
const HIDDEN_COMMANDS = ['new', 'clear'];

function commandNames() {
  return [...new Set([...Object.keys(SLASH), ...Object.keys(ALIAS), ...HIDDEN_COMMANDS])].sort();
}

/** Args already committed (not the partial token being typed). */
function filledArgs(after = '') {
  const raw = String(after || '');
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  return /\s$/.test(raw) ? tokens : tokens.slice(0, -1);
}

function chatRefCandidates(ctx) {
  return (ctx.chats || []).flatMap((row, i) =>
    [String(i + 1), row.id, String(row.id || '').slice(0, 8)].filter(Boolean)
  );
}

function joinHint(items, fallback = '') {
  const list = (items || []).map(String).filter(Boolean);
  if (!list.length) return fallback;
  return list.slice(0, 10).join('  ');
}

/**
 * Positional candidates + a human hint for the next argument.
 * `hint` stays set even when the next arg is free text (NAME, URL, SECRET…).
 */
function argGuide(cmd, ctx, after = '', opts = {}) {
  const filled = filledArgs(after);
  const n = filled.length;
  const providers = (ctx.providers || []).map(String);
  const none = { candidates: [], hint: '' };

  switch (cmd) {
    case 'help':
      return n >= 1
        ? none
        : { candidates: Object.keys(SLASH), hint: 'command  (e.g. stream, api, mode)' };
    case 'stream':
    case 'think':
    case 'yolo':
    case 'router':
      return n >= 1 ? none : { candidates: ['on', 'off'], hint: 'on  off' };
    case 'region':
      return n >= 1 ? none : { candidates: ['auto', 'us', 'eu', 'ap'], hint: 'auto  us  eu  ap' };
    case 'vet':
      return n >= 1 ? none : { candidates: ['1', '2', '3'], hint: '1  2  3' };
    case 'security':
      return n >= 1 ? none : { candidates: ['tier1', 'tier2.5'], hint: 'tier1  tier2.5' };
    case 'voice':
      return n >= 1 ? none : { candidates: ['hold', 'tap', 'off'], hint: 'hold  tap  off' };
    case 'chat': {
      const head = String(filled[0] || '').toLowerCase();
      const refs = chatRefCandidates(ctx);
      const names = (ctx.workspaces || []).map(String);
      if (n === 0) {
        return {
          candidates: ['list', 'new', 'rename', 'move', 'rm', ...refs],
          hint: joinHint(['list', 'new', 'rename', 'move', 'rm', ...refs], 'list  new  n  rename  move  rm'),
        };
      }
      if (head === 'list' || head === 'ls' || head === 'new' || head === 'clear') return none;
      if (head === 'rm' || head === 'remove' || head === 'delete') {
        return n >= 2
          ? none
          : { candidates: ['all', ...refs], hint: joinHint(['all', ...refs], 'n  id  all') };
      }
      if (head === 'rename') {
        if (n === 1) return { candidates: refs, hint: joinHint(refs, 'n  id  or TITLE') };
        return { candidates: [], hint: 'TITLE' };
      }
      if (head === 'move') {
        if (n === 1) {
          return {
            candidates: [...refs, 'global', ...names],
            hint: joinHint([...refs, 'global', ...names], 'n  id  or DEST'),
          };
        }
        return n >= 3
          ? none
          : { candidates: ['global', ...names], hint: joinHint(['global', ...names], 'DEST') };
      }
      return none;
    }
    case 'workspace': {
      const head = String(filled[0] || '').toLowerCase();
      const names = (ctx.workspaces || []).map(String);
      if (n === 0) {
        return {
          candidates: ['list', 'use', 'exit', 'add', 'rm', 'here', 'move', 'status', ...names],
          hint: 'list  use  exit  add  rm  here  move  (or workspace name)',
        };
      }
      if (head === 'use' || head === 'rm' || head === 'remove') {
        return n >= 2
          ? none
          : {
              candidates: names,
              hint: names.length
                ? joinHint(names, head === 'use' ? 'NAME' : 'NAME  (or Enter = active)')
                : head === 'use'
                  ? 'NAME'
                  : 'NAME  (or Enter = active)',
            };
      }
      if (head === 'add') {
        if (n === 1) return { candidates: [], hint: 'NAME  [PATH]' };
        if (n === 2) return { candidates: [], hint: 'PATH  (optional, default cwd)' };
        return none;
      }
      if (head === 'move') {
        return n >= 2 ? none : { candidates: ['global', ...names], hint: 'global  or  workspace NAME' };
      }
      return none;
    }
    case 'mode':
      return n >= 1
        ? none
        : { candidates: ['auto', 'ask', 'plan', 'agent'], hint: 'auto  ask  plan  agent' };
    case 'model': {
      if (n >= 1) return none;
      const models = ['auto', ...(ctx.models || []).map(String)];
      return { candidates: models, hint: joinHint(models, 'id  or  auto') };
    }
    case 'delete':
    case 'forget': {
      if (n >= 1) return none;
      const refs = chatRefCandidates(ctx);
      return {
        candidates: ['all', ...refs],
        hint: refs.length ? joinHint(['all', ...refs], 'n  id  title  all') : 'n  id  title  all',
      };
    }
    case 'rename': {
      const refs = chatRefCandidates(ctx);
      if (n === 0) return { candidates: refs, hint: joinHint(refs, 'n  id  or TITLE') };
      return { candidates: [], hint: 'TITLE' };
    }
    case 'api':
    case 'provider':
    case 'key': {
      const raw = String(opts.raw || '').toLowerCase();
      if (raw === 'key' || raw === 'keys') {
        if (n === 0) {
          return {
            candidates: ['show', 'set', 'new', 'roll', 'revoke'],
            hint: 'show  set  new  roll  revoke',
          };
        }
        if (String(filled[0] || '').toLowerCase() === 'set' && n === 1) {
          return { candidates: [], hint: 'SECRET  (slt_… or provider token)' };
        }
        return none;
      }
      const head = String(filled[0] || '').toLowerCase();
      if (n === 0) {
        return {
          candidates: ['list', 'add', 'use', 'rm', 'url', 'key', ...providers],
          hint: 'list  add  use  rm  url  key  (or endpoint id)',
        };
      }
      if (head === 'key' || head === 'keys') {
        if (n === 1) {
          return {
            candidates: ['show', 'set', 'new', 'roll', 'revoke'],
            hint: 'show  set  new  roll  revoke',
          };
        }
        if (String(filled[1] || '').toLowerCase() === 'set' && n === 2) {
          return { candidates: [], hint: 'SECRET  (slt_… or provider token)' };
        }
        return none;
      }
      if (head === 'use' || head === 'switch') {
        if (n >= 2) return none;
        return {
          candidates: providers,
          hint: providers.length ? joinHint(providers, 'ENDPOINT') : 'ENDPOINT  (/api to list)',
        };
      }
      if (head === 'rm' || head === 'remove' || head === 'delete') {
        if (n >= 2) return none;
        return {
          candidates: providers,
          hint: providers.length ? joinHint(providers, 'ENDPOINT') : 'ENDPOINT',
        };
      }
      if (head === 'add') {
        if (n === 1) return { candidates: [], hint: 'NAME  then URL  (e.g. openai https://api.openai.com/v1)' };
        if (n === 2) return { candidates: [], hint: 'URL  (https://…/v1)' };
        return none;
      }
      if (head === 'url') {
        if (n === 1) return { candidates: [], hint: 'URL  (https://…/v1)' };
        return none;
      }
      return none;
    }
    default:
      return none;
  }
}

function emptyComplete(line, hint = '') {
  return { completed: line, matches: [], hint };
}

export function completeSlash(input, ctx = {}) {
  const line = String(input || '');
  if (!line.startsWith('/')) return emptyComplete(line);

  const space = line.indexOf(' ');
  if (space === -1) {
    const prefix = line.slice(1).toLowerCase();
    const hits = commandNames().filter((n) => n.startsWith(prefix));
    if (!hits.length) return emptyComplete(line);
    const canons = [...new Set(hits.map((n) => canonSlash(n)))];
    if (canons.length === 1) {
      const done = `/${canons[0]} `;
      return { completed: done, matches: [done], hint: SLASH[canons[0]]?.summary || '' };
    }
    const labels = canons.map((n) => `/${n}`);
    const common = commonPrefix(labels);
    return {
      completed: common.length > line.length ? common : line,
      matches: labels.map((n) => `${n} `),
      hint: labels.join('  '),
    };
  }

  const rawCmd = line.slice(1, space);
  const cmd = canonSlash(rawCmd);
  const after = line.slice(space + 1);
  const last = /\s$/.test(line) ? '' : line.slice(line.search(/\S+$/));
  const head = line.slice(0, line.length - last.length);
  const guide = argGuide(cmd, ctx, after, { raw: rawCmd });
  const hits = (guide.candidates || []).filter((c) =>
    String(c).toLowerCase().startsWith(String(last).toLowerCase())
  );
  const uniq = [...new Set(hits)];
  if (!uniq.length) {
    // Free-text next arg (NAME, URL, SECRET…) — keep an instructional hint.
    return emptyComplete(line, guide.hint || '');
  }
  if (!last && uniq.length > 1) {
    return {
      completed: line,
      matches: uniq.map((token) => `${head}${token}${String(token).endsWith('/') ? '' : ' '}`),
      hint: guide.hint || joinHint(uniq),
    };
  }
  if (uniq.length === 1) {
    const token = uniq[0];
    const done = `${head}${token}${String(token).endsWith('/') ? '' : ' '}`;
    // Peek the guide after accepting this token so the hint teaches the next step.
    const nextAfter = `${filledArgs(after).concat(token).join(' ')} `;
    const next = argGuide(cmd, ctx, nextAfter, { raw: rawCmd });
    return { completed: done, matches: [done], hint: next.hint || guide.hint || '' };
  }
  const common = commonPrefix(uniq);
  return {
    completed: common.length > last.length ? `${head}${common}` : line,
    matches: uniq.map((token) => `${head}${token}`),
    hint: guide.hint || joinHint(uniq),
  };
}
