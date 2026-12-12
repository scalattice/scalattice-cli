import fs from 'node:fs';
import path from 'node:path';
import { stdin as input, stdout as output } from 'node:process';
import { print } from '../io.js';
import { loadBilling, bannerCreditLines, creditsText, bracketWhoamiText } from '../commands/misc.js';
import { resolveBracketAuth } from './auth.js';
import {
  createBracketKey,
  describeBracketKey,
  formatBracketKeyStatus,
  formatRevokeResult,
  formatRollResult,
  formatSetResult,
  lastFourOf,
  revokeBracketKey,
  rollBracketKey,
} from './key.js';
import {
  addProvider,
  findProvider,
  formatProviderList,
  formatProviderSwitch,
  getActiveProvider,
  isScalatticeProvider,
  listProviders,
  looksLikeProviderSecret,
  patchProvider,
  providerKey,
  removeProvider,
  setActiveProviderKey,
  setActiveProviderModel,
  useProvider,
} from './providers.js';
import { listModels } from './client.js';
import { runLoop } from './loop.js';
import { createPermissions } from './permissions.js';
import { buildSystemPrompt, catalogContextTokens, compactMessages, pickDefaultModel } from './prompt.js';
import { loadLastBracketModel, saveLastBracketModel } from '../config.js';
import {
  loadLastSession,
  loadSession,
  saveSession,
  newChatId,
  listSessions,
  resolveSessionRef,
  deleteSession,
  formatSessionList,
  titleFromMessages,
  moveSessionWorkspace,
  renameSession,
  deleteWorkspaceSessions,
} from './session.js';
import {
  loadWorkspaceStore,
  listWorkspaces,
  getActiveWorkspace,
  addWorkspace,
  useWorkspace,
  exitWorkspace,
  removeWorkspace,
  formatWorkspaceList,
  formatWorkspaceStatus,
  findWorkspace,
  shortWorkspacePath,
} from './workspace.js';
import { buildExplorerRows, listAgentsForChat } from './explorer.js';
import { createBlackboard } from './agents/blackboard.js';
import { createAgentRuntime } from './agents/runtime.js';
import { createBackgroundShells } from './background.js';
import { createCheckpointStore } from './checkpoint.js';
import { runHooks } from './hooks.js';
import { createMcpPool } from './mcpClient.js';
import { loadSkills, skillsCatalog } from './skills.js';
import { createToolRunner, TOOL_DEFS, toolSummary, toolsBlock } from './tools.js';
import { buildUserContent } from './images.js';
import { prepareBracketTurn } from './turn.js';
import { createTui } from './tui.js';
import { looksLikePlanApproval } from './router.js';
import {
  defaultSettings,
  formatModelLabel,
  formatModeLabel,
  parseBoolArg,
  patchSettings,
  settingsLine,
} from './settings.js';
import { settingNote, settingsBlock, slashHelp, canonSlash, completeSlash } from './slash.js';
import { installTerminalSetup, terminalSetupHelp } from './terminalSetup.js';
import { defaultVoiceSettings, detectRecorder, loadVoiceSettings, parseVoiceArg, saveVoiceSettings } from './voice.js';
import { dataDir } from '../config.js';

export const BRACKET_HELP = `scalattice bracket: coding harness (reads/edits files, runs commands)

Usage:
  scalattice bracket
  scalattice bracket "fix the failing tests"
  scalattice bracket --print "summarize this repo"
  scalattice bracket --yolo "apply the refactor"
  scalattice bracket --continue
  scalattice bracket api [list|add|use|remove|key …]
  scalattice bracket key [show|set|new|roll|revoke] [--show]   (alias of api key)

Flags:
  --yolo, --auto, --dangerously-skip-permissions
      Skip approval prompts for shell and writes
  --print, -p
      One shot, then exit (writes/shell still need --yolo unless you approve)
  --model ID
      Catalog model (default: qwen-3-coder-30b-a3b, or SCALATTICE_BRACKET_MODEL)
  --cwd PATH
      Workspace root (default: current directory)
  --max-turns N
      Optional cap on model↔tool turns (unset = no limit, like Claude Code interactive)
  --continue, -c
      Resume the last Bracket chat (interactive already does this; required for --print)
  --stream / --no-stream
      SSE streaming (default on). Streaming needs vet 1 and tier1.
  --think / --no-think
      Request model thinking on the last user turn (default on)
  --router / --no-router
      Per-turn advisor (default on). Picks model, tools, and files from the catalog.
  --mode auto|ask|plan|agent
      How tools work (default auto). --plan / --ask / --agent still pin those.
  --region auto|us|eu|ap
      body.scalattice.region (default auto)
  --vet 1|2|3
      body.scalattice.vetReplicas. Values above 1 turn streaming off.
  --security tier1|tier2.5
      body.scalattice.security. tier2.5 turns streaming off.
  --sandbox off|docker
      Tool shell isolation (default off = hardened host). docker needs Docker on PATH.
  --image PATH, -i PATH
      Attach image file(s) to the first prompt (repeatable / comma-separated). Codex-style.

Env: SCALATTICE_STREAM, SCALATTICE_THINKING, SCALATTICE_REGION,
     SCALATTICE_VET_REPLICAS, SCALATTICE_SECURITY, SCALATTICE_BRACKET_SANDBOX

Inside Bracket:
  /help [command]     explain one command (try /help stream)
  /settings           labeled stream / think / region / vet / security
  /stream /think /region /vet /security /model /yolo /credits /whoami /api
  /chat /rename /delete /compact /exit
  /workspace [list|use|exit|add|here|move|rm]
  /mode /router /rewind /checkpoints /mcp /agents /skills /tools
  /voice [hold|tap|off]   dictate prompts (hold Space / tap Space)
  Images: Ctrl+V / Alt+V paste screenshot · drag-drop a file · path in the prompt
  Keys: Enter send · Shift+Enter / Ctrl+J newline · Ctrl+←/→ word · Ctrl+Backspace / Ctrl+W delete word
  ↑/↓ recall recent slash commands · Ctrl+↑/↓ scroll chat · PgUp/PgDn also scroll
  Tab completes commands, flags, models, and chat ids.

Auth: Bracket does not use CLI login. Set a developer inference key (slt_…) yourself:
  export SCALATTICE_API_KEY=slt_…
  scalattice bracket api key set slt_…
  /api key set slt_…   (inside Bracket; you can open Bracket first, then set it)
Do not use slt_mgmt_… or slt_provider_…. Key file: ~/.config/scalattice/bracket.key (0600).
Optional mint (needs CLI login only for that step): /api key new
Manage keys: /api key set | new | roll | revoke
Endpoints: /api add NAME URL · /api use NAME
scalattice bracket api key --show prints the full secret. /api key never does.
`;

function deltaPart(part) {
  return typeof part === 'string' ? { type: 'content', text: part } : part;
}

async function completeTurn({
  messages,
  model,
  auth,
  cwd,
  permissions,
  todos,
  maxTurns,
  settings,
  catalog,
  ui,
  mcp,
  checkpoints,
  backgrounds,
  blackboard,
  agentRuntime,
  signal: outerSignal,
}) {
  const ac = new AbortController();
  const signal = outerSignal || ac.signal;
  const onSig = () => ac.abort();
  if (!ui) process.once('SIGINT', onSig);
  const extraTools = mcp?.tools?.() || [];
  const prepared = await prepareBracketTurn({
    messages,
    model,
    auth,
    cwd,
    settings,
    catalog,
    extraTools,
    yolo: permissions?.yolo,
    signal,
    onNote: (msg) => ui?.note?.(msg),
  });
  const hookNote = await runHooks('UserPromptSubmit', { cwd, signal });
  if (hookNote) ui?.note?.(hookNote);

  const sandbox = settings?.sandbox || 'off';
  const board =
    blackboard ||
    createBlackboard({
      sessionDir: path.join(dataDir(), 'bracket-sessions', '_live'),
    });
  const runtime =
    agentRuntime ||
    createAgentRuntime({
      cwd,
      auth,
      permissions,
      todos,
      checkpoints,
      backgrounds,
      mcp,
      settings: { ...(settings || {}), model: prepared.model || model },
      catalog,
      blackboard: board,
      sandbox,
      onAgentEvent: (ev) => {
        if (ev?.type === 'start') ui?.note?.(`agent ${ev.agent.id} (${ev.agent.role}) started`);
        if (ev?.type === 'done') ui?.note?.(`agent ${ev.agent.id} done`);
        if (ev?.type === 'error') ui?.note?.(`agent ${ev.agent.id} error: ${ev.agent.error}`);
      },
    });
  const runTool = createToolRunner({
    cwd,
    permissions,
    todos,
    signal,
    checkpoints,
    backgrounds,
    mcp,
    sandbox,
    blackboard: board,
    agents: {
      spawn: (args) =>
        runtime.spawn({
          role: args.role || 'coder',
          task: args.task,
          model: args.model || prepared.model || model,
          depth: 1,
          signal,
        }),
      awaitAgents: (ids) => runtime.awaitAgents(ids),
      list: () => runtime.listLive(),
    },
    runDelegate: async (args) =>
      runtime.spawn({
        role: args.role || 'coder',
        task: args.task,
        model: args.model || prepared.model || model,
        depth: 1,
        signal,
      }),
  });
  const stream = settings?.stream !== false;
  try {
    const result = await runLoop({
      messages: prepared.messages,
      tools: prepared.tools,
      model: prepared.model,
      apiUrl: auth.apiUrl,
      apiKey: auth.apiKey,
      runTool,
      maxTurns,
      stream,
      settings: {
        ...(settings || {}),
        thinking: settings?.thinking !== false && prepared.thinking,
        maxContextTokens: catalogContextTokens(catalog, prepared.model),
      },
      signal,
      onTurnStart: () => ui?.startAssistant?.(),
      onRetry: (msg) => ui?.note?.(msg),
      onDelta: (part) => {
        const p = deltaPart(part);
        if (ui) ui.writeDelta(p);
        else if (stream && p.type === 'content' && p.text) process.stdout.write(p.text);
      },
      onTool: ({ summary }) => {
        if (ui) ui.tool(summary);
        else print(`▸ ${summary}`);
      },
      onToolDone: ({ result }) => {
        if (ui) ui.toolResult?.(result);
        else if (result) {
          const line = String(result).split('\n')[0];
          print(`  ${line.slice(0, 180)}`);
        }
      },
      onAssistantEnd: (assistant) => {
        if (ui) {
          if (assistant.tool_calls?.length) ui.replaceAssistant(assistant.content || '');
          ui.endAssistant();
          if (assistant.finish_reason === 'length') {
            ui.note('Stopped: hit the 2048-token reply cap (not the context window). Ask it to continue.');
          }
        } else if (stream && assistant.content) process.stdout.write('\n');
        if (!ui && !stream && assistant.content) print(assistant.content);
        if (!ui && !stream) {
          for (const call of assistant.tool_calls || []) {
            print(`▸ ${toolSummary(call)}`);
          }
        }
        if (!ui && assistant.finish_reason === 'length') {
          print('Stopped: hit the 2048-token reply cap (not the context window).');
        }
      },
    });
    if (result.reason === 'max_turns') {
      const msg = `Stopped: hit --max-turns ${maxTurns}. Continue in chat, or rerun with a higher --max-turns.`;
      if (ui) ui.note(msg);
      else print(msg);
    }
    if (result.reason === 'empty') {
      const msg = 'The model stopped before an answer. Try again, or /think off.';
      if (ui) ui.note(msg);
      else print(msg);
    }
    return { messages: result.messages, model: prepared.model, route: prepared.route };
  } finally {
    if (!ui) process.removeListener('SIGINT', onSig);
  }
}

export async function cmdBracket(opts = {}) {
  const flags = opts.flags || {};
  let promptText = String(opts.prompt || '').trim();
  const homeCwd = path.resolve(flags.cwd || process.cwd());
  let wsStore = loadWorkspaceStore();
  let activeWs = getActiveWorkspace(wsStore);
  let cwd = activeWs ? path.resolve(activeWs.root) : homeCwd;
  const yolo = Boolean(flags.yolo);
  const printMode = Boolean(flags.print);
  const interactive = !printMode && input.isTTY && output.isTTY;
  // No default cap — Claude Code interactive has none; --max-turns is opt-in (handy for --print).
  const maxTurns =
    Number.isFinite(flags.maxTurns) && flags.maxTurns > 0 ? flags.maxTurns : Number.POSITIVE_INFINITY;
  let settings = defaultSettings(flags);

  if (printMode && !promptText) {
    promptText = fs.readFileSync(0, 'utf8').trim();
  }

  let auth = await resolveBracketAuth(undefined, { allowMissing: interactive });
  if (auth.authNote) print(auth.authNote);
  settings = patchSettings(settings, { providerId: auth.providerId || 'scalattice' });
  const keyBannerLabel = () => {
    if (!auth?.apiKey) return '';
    const four = lastFourOf(auth.apiKey);
    const src = auth.keySource || 'key';
    return four ? `${src} …${four}` : src;
  };
  let catalog = [];
  try {
    if (auth.apiKey) catalog = await listModels({ apiUrl: auth.apiUrl, apiKey: auth.apiKey });
  } catch {
    /* catalog optional */
  }
  let modelIds = catalog.map((m) => m.id);
  let model =
    (flags.model && String(flags.model).toLowerCase() !== 'auto' ? flags.model : '') ||
    pickDefaultModel(modelIds, getActiveProvider().model || loadLastBracketModel());
  let routedModel = '';
  if (settings.modelPinned && model) {
    saveLastBracketModel(model);
    setActiveProviderModel(model);
  }

  const activeWorkspaceId = () => (activeWs ? activeWs.id : '');
  let liveYolo = yolo;
  const systemPromptOpts = () => ({
    cwd,
    model,
    yolo: liveYolo,
    workspaceName: activeWs?.name || '',
    workspaceId: activeWorkspaceId(),
  });

  let messages;
  let chatId;
  let chatTitle;
  let chatCreatedAt;
  let checkpoints;
  let blackboard;
  let resumedChat = false;

  const applySessionWorkspace = (rec) => {
    const want = rec?.workspaceId || '';
    if (want === activeWorkspaceId()) return;
    if (!want) {
      exitWorkspace(wsStore);
      wsStore = loadWorkspaceStore();
      activeWs = null;
      cwd = homeCwd;
      return;
    }
    const ws = findWorkspace(want, wsStore) || wsStore.workspaces?.find((w) => w.id === want);
    if (!ws) return;
    useWorkspace(ws.id, wsStore);
    wsStore = loadWorkspaceStore();
    activeWs = getActiveWorkspace(wsStore) || ws;
    cwd = path.resolve(activeWs.root);
  };

  const adoptSession = (prev) => {
    applySessionWorkspace(prev);
    messages = prev.messages;
    chatId = prev.id || newChatId();
    chatTitle = prev.title || titleFromMessages(prev.messages);
    chatCreatedAt = prev.createdAt;
    checkpoints = createCheckpointStore({ cwd, chatId });
    if (prev.model && !flags.model) {
      model = prev.model;
      if (settings.modelPinned) {
        saveLastBracketModel(model);
        setActiveProviderModel(model);
      } else {
        routedModel = prev.model;
      }
    }
    resumedChat = true;
  };

  // Interactive (and --continue): reopen the exact last chat. Print mode stays one-shot/blank
  // unless --continue is set.
  if (flags.continue || interactive) {
    const prev = loadLastSession();
    if (flags.continue && !prev?.messages?.length) {
      throw new Error('No previous Bracket chat to continue.');
    }
    if (prev?.messages?.length) adoptSession(prev);
  }
  if (!messages) {
    chatId = newChatId();
    chatTitle = 'New chat';
    chatCreatedAt = undefined;
    messages = [{ role: 'system', content: buildSystemPrompt(systemPromptOpts()) }];
    checkpoints = createCheckpointStore({ cwd, chatId });
  }

  const todos = [];
  const mcp = createMcpPool({ cwd });
  const backgrounds = createBackgroundShells();
  try {
    await mcp.start();
  } catch {
    /* MCP optional */
  }

  blackboard = createBlackboard({
    sessionDir: path.join(dataDir(), 'bracket-sessions', chatId),
  });

  const hasUserTurns = (msgs) => (msgs || []).some((m) => m?.role === 'user');

  if (!interactive) {
    const permissions = createPermissions({ yolo, interactive: false });
    liveYolo = permissions.yolo;
    if (!promptText) throw new Error('Pass a prompt, or run `scalattice bracket` in a terminal.');
    const launch = Array.isArray(flags.images) ? flags.images : [];
    const content = buildUserContent(promptText, {
      cwd,
      attachments: launch.map((p) => ({ abs: path.resolve(cwd, p) })),
    });
    messages.push({ role: 'user', content });
    try {
      const out = await completeTurn({
        messages,
        model,
        auth,
        cwd,
        permissions,
        todos,
        maxTurns,
        settings,
        catalog,
        mcp,
        checkpoints,
        backgrounds,
        blackboard,
      });
      messages = out.messages;
      if (out.model && !settings.modelPinned) model = out.model;
      saveSession({
        id: chatId,
        title: chatTitle,
        createdAt: chatCreatedAt,
        cwd,
        workspaceId: activeWorkspaceId(),
        model,
        messages,
      });
    } finally {
      mcp.stop();
    }
    return;
  }

  let voice = loadVoiceSettings();
  const tuiOpts = {
    cwd: () => cwd,
    getAuth: () => auth,
    getVoice: () => voice,
    getFooterStatus: () => ({
      mode: formatModeLabel({
        pinned: settings.modePinned,
        mode: settings.agentMode,
      }),
      model: formatModelLabel({
        pinned: settings.modelPinned,
        model,
        routed: routedModel,
      }),
    }),
    complete: (line) =>
      completeSlash(line, {
        models: modelIds,
        providers: listProviders().map((p) => p.id),
        chats: chatListForUi(),
        workspaces: listWorkspaces(wsStore).map((w) => w.name),
        cwd,
      }),
  };
  const ui = createTui(tuiOpts);
  const launchImages = Array.isArray(flags.images) ? flags.images : [];
  const permissions = createPermissions({
    yolo,
    interactive: true,
    ask: (toolName, summary) => ui.approve(toolName, summary),
  });
  liveYolo = permissions.yolo;
  const persist = () => {
    if (!hasUserTurns(messages) && (!chatTitle || chatTitle === 'New chat')) return;
    const saved = saveSession({
      id: chatId,
      title: chatTitle === 'New chat' ? undefined : chatTitle,
      createdAt: chatCreatedAt,
      cwd,
      workspaceId: activeWorkspaceId(),
      model,
      messages,
    });
    chatId = saved.id;
    chatTitle = saved.title;
    chatCreatedAt = saved.createdAt;
    if (settings.modelPinned) {
      saveLastBracketModel(model);
      setActiveProviderModel(model);
    }
    syncHeader();
  };
  let billing = null;
  /** Tab complete: chats in the active scope. */
  const chatListForUi = () => listSessions({ workspaceId: activeWorkspaceId(), limit: 80 });
  /** Sidebar explorer: all workspaces → chats → agents. */
  const explorerForUi = () =>
    buildExplorerRows({
      workspaces: wsStore,
      activeWorkspaceId: activeWorkspaceId(),
      currentChatId: chatId,
      currentChatTitle: chatTitle,
      currentWorkspaceId: activeWorkspaceId(),
      agentsForChat: (id) => {
        if (id === chatId && blackboard?.listAgents) return blackboard.listAgents();
        return listAgentsForChat(id);
      },
    });
  const headerBits = () => ({
    model: formatModelLabel({
      pinned: settings.modelPinned,
      model,
      routed: routedModel,
    }),
    mode: formatModeLabel({
      pinned: settings.modePinned,
      mode: settings.agentMode,
    }),
    provider: auth.providerName || getActiveProvider().name,
    yolo: permissions.yolo,
    policy: settingsLine(settings),
    credits: bannerCreditLines(billing, model),
    email: keyBannerLabel(),
    chat: chatTitle,
    chats: chatListForUi(),
    explorer: explorerForUi(),
    workspaceCwd: cwd,
    workspaceName: activeWs?.name || '',
    currentId: chatId,
  });
  const syncHeader = () => {
    ui.updateBanner(headerBits());
  };

  const bindBlackboard = (id) => {
    blackboard = createBlackboard({
      sessionDir: path.join(dataDir(), 'bracket-sessions', id),
    });
  };

  const refreshSystemPrompt = () => {
    liveYolo = permissions.yolo;
    const content = buildSystemPrompt(systemPromptOpts());
    if (messages[0]?.role === 'system') messages[0] = { role: 'system', content };
    else messages.unshift({ role: 'system', content });
  };

  const startBlankChat = (note, { skipPersist = false } = {}) => {
    if (!skipPersist) persist();
    chatId = newChatId();
    chatTitle = 'New chat';
    chatCreatedAt = undefined;
    messages = [{ role: 'system', content: buildSystemPrompt(systemPromptOpts()) }];
    checkpoints = createCheckpointStore({ cwd, chatId });
    bindBlackboard(chatId);
    routedModel = '';
    ui.clearTranscript();
    syncHeader();
    ui.note(note);
  };

  const openChat = (rec, { skipPersist = false, note } = {}) => {
    if (!skipPersist) persist();
    chatId = rec.id;
    chatTitle = rec.title || titleFromMessages(rec.messages);
    chatCreatedAt = rec.createdAt;
    messages = rec.messages || [{ role: 'system', content: buildSystemPrompt(systemPromptOpts()) }];
    if (rec.model && !flags.model) {
      model = rec.model;
      if (settings.modelPinned) saveLastBracketModel(model);
      else routedModel = rec.model;
    }
    saveSession({
      ...rec,
      id: chatId,
      title: chatTitle,
      cwd: rec.cwd || cwd,
      workspaceId: rec.workspaceId !== undefined ? rec.workspaceId : activeWorkspaceId(),
      model,
      messages,
    });
    checkpoints = createCheckpointStore({ cwd, chatId });
    bindBlackboard(chatId);
    ui.replay(messages);
    syncHeader();
    ui.note(note || `Opened ${chatTitle}`);
  };

  const enterWorkspaceScope = (rec, { note } = {}) => {
    persist();
    useWorkspace(rec.id, wsStore);
    wsStore = loadWorkspaceStore();
    activeWs = getActiveWorkspace(wsStore) || rec;
    cwd = path.resolve(activeWs.root);
    const prev = loadLastSession({ workspaceId: activeWs.id });
    const scopeNote =
      note ||
      `Workspace - ${activeWs.name}\nWorkspace Directory - ${shortWorkspacePath(activeWs.root)}`;
    if (prev?.messages?.length) {
      openChat(prev, { skipPersist: true, note: `${scopeNote}\nOpened ${prev.title || 'chat'}` });
    } else {
      startBlankChat(`${scopeNote}\nNothing here yet — blank chat.`, { skipPersist: true });
    }
    refreshSystemPrompt();
    syncHeader();
  };

  const leaveWorkspaceScope = ({ note } = {}) => {
    persist();
    exitWorkspace(wsStore);
    wsStore = loadWorkspaceStore();
    activeWs = null;
    cwd = homeCwd;
    const prev = loadLastSession({ workspaceId: '' });
    const scopeNote =
      note || `Workspace - Global\nWorkspace Directory - ${shortWorkspacePath(cwd)}`;
    if (prev?.messages?.length) {
      openChat(prev, { skipPersist: true, note: `${scopeNote}\nOpened ${prev.title || 'chat'}` });
    } else {
      startBlankChat(`${scopeNote}\nNothing in Global yet — blank chat.`, { skipPersist: true });
    }
    refreshSystemPrompt();
    syncHeader();
  };

  const applyWorkspaceId = (want) => {
    const id = want || '';
    if (id === activeWorkspaceId()) return true;
    if (!id) {
      exitWorkspace(wsStore);
      wsStore = loadWorkspaceStore();
      activeWs = null;
      cwd = homeCwd;
      return true;
    }
    const ws = findWorkspace(id, wsStore) || wsStore.workspaces?.find((w) => w.id === id);
    if (!ws) return false;
    useWorkspace(ws.id, wsStore);
    wsStore = loadWorkspaceStore();
    activeWs = getActiveWorkspace(wsStore) || ws;
    cwd = path.resolve(activeWs.root);
    return true;
  };

  const openChatMaybeSwitchWorkspace = (rec) => {
    if (!rec) return;
    if (rec.id === chatId && (rec.workspaceId || '') === activeWorkspaceId()) return;
    persist();
    if (!applyWorkspaceId(rec.workspaceId || '')) {
      ui.note('That chat’s workspace is gone. /workspace list');
      return;
    }
    openChat(rec, { skipPersist: true });
    refreshSystemPrompt();
    syncHeader();
  };

  tuiOpts.onOpenChat = ({ id }) => {
    if (!id || id === chatId) return;
    openChatMaybeSwitchWorkspace(loadSession(id));
  };

  tuiOpts.onExplorerSelect = ({ kind, id, workspaceId, chatId: agentChatId }) => {
    if (kind === 'workspace') {
      const wid = workspaceId || '';
      if (wid === activeWorkspaceId()) return;
      if (!wid) {
        leaveWorkspaceScope();
        return;
      }
      const rec = findWorkspace(wid, wsStore) || findWorkspace(id, wsStore);
      if (!rec) {
        ui.note('No such workspace.');
        return;
      }
      enterWorkspaceScope(rec);
      return;
    }
    if (kind === 'chat') {
      if (!id || id === chatId) return;
      openChatMaybeSwitchWorkspace(loadSession(id));
      return;
    }
    if (kind === 'agent') {
      const parent = agentChatId || id;
      if (parent && parent !== chatId) openChatMaybeSwitchWorkspace(loadSession(parent));
    }
  };

  /** Last printed /chat list rows — /chat N uses this numbering when set. */
  let lastChatList = null;

  const chatsNote = () => {
    const scope = activeWorkspaceId();
    const rows = listSessions({ workspaceId: scope, limit: 30 });
    lastChatList = rows;
    const body = formatSessionList(rows, chatId, {
      showCwd: rows.some((r) => r.cwd && r.cwd !== cwd),
    });
    const hint = activeWs
      ? `Workspace - ${activeWs.name}. /chat 2 · /chat rename|move|rm · /workspace exit`
      : 'Workspace - Global. /chat 2 · /chat rename|move|rm · /workspace use NAME';
    return `${hint}\n\n${body}`;
  };

  const scopeRefOpts = () => ({
    workspaceId: activeWorkspaceId(),
    list: lastChatList || listSessions({ workspaceId: activeWorkspaceId(), limit: 120 }),
  });

  const looksLikeChatRef = (token) => {
    const t = String(token || '');
    return /^\d+$/.test(t) || /^c[a-z0-9._-]+$/i.test(t);
  };

  const resolveScopedChat = (ref) => {
    if (!ref) return { session: { id: chatId, title: chatTitle } };
    return resolveSessionRef(ref, scopeRefOpts());
  };

  const deleteChatById = (id, title) => {
    const wasCurrent = id === chatId;
    const gone = deleteSession(id, { workspaceId: activeWorkspaceId() });
    if (wasCurrent) {
      const next = listSessions({ workspaceId: activeWorkspaceId(), limit: 1 })[0];
      const note = gone ? `Deleted ${title || id}.` : 'Blank chat.';
      if (next) openChat(loadSession(next.id), { skipPersist: true, note });
      else startBlankChat(note, { skipPersist: true });
      return 'save';
    }
    if (gone) {
      syncHeader();
      ui.note(`Deleted ${title || id}`);
    } else {
      ui.note(`No saved chat ${title || id}`);
    }
    return 'ok';
  };

  const deleteAllScopedChats = () => {
    const scope = activeWorkspaceId();
    const rows = listSessions({ workspaceId: scope, limit: 500 });
    if (!rows.length) {
      ui.note('Nothing in this scope.');
      return 'ok';
    }
    persist();
    let n = 0;
    for (const row of rows) {
      if (deleteSession(row.id, { workspaceId: scope })) n += 1;
    }
    startBlankChat(`Cleared this scope (${n} deleted).`, { skipPersist: true });
    return 'save';
  };

  const renameChat = (session, title) => {
    const next = String(title || '').trim();
    if (!next) {
      ui.note('Usage: /rename [n|id] TITLE');
      return 'ok';
    }
    if (session.id === chatId) {
      chatTitle = next;
      persist();
      syncHeader();
      ui.note(`Renamed to ${chatTitle}`);
      return 'ok';
    }
    try {
      const saved = renameSession(session.id, next);
      if (!saved) {
        ui.note(`No saved chat ${session.title || session.id}`);
        return 'ok';
      }
      syncHeader();
      ui.note(`Renamed ${session.title || session.id} → ${saved.title}`);
      return 'ok';
    } catch (err) {
      ui.note(err?.message || String(err));
      return 'ok';
    }
  };

  const parseRenameRequest = (raw) => {
    const words = String(raw || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return { show: true };
    if (looksLikeChatRef(words[0]) && words.length >= 2) {
      const found = resolveScopedChat(words[0]);
      if (found.error) return found;
      return { session: found.session, title: words.slice(1).join(' ') };
    }
    return { session: { id: chatId, title: chatTitle }, title: words.join(' ') };
  };

  const parseMoveRequest = (raw) => {
    const words = String(raw || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      return { error: 'Usage: /chat move [n|id] WORKSPACE|global' };
    }
    let session = { id: chatId, title: chatTitle };
    let destWords = words;
    if (looksLikeChatRef(words[0]) && words.length >= 2) {
      const found = resolveScopedChat(words[0]);
      if (!found.error) {
        session = found.session;
        destWords = words.slice(1);
      }
    }
    const dest = destWords.join(' ').trim();
    if (!dest) return { error: 'Usage: /chat move [n|id] WORKSPACE|global' };
    return { session, dest };
  };

  const moveChatToDest = (session, destRaw) => {
    const dest = String(destRaw || '').trim();
    const lower = dest.toLowerCase();
    let targetId = '';
    let label = 'Global';
    if (!(lower === 'global' || lower === 'home' || lower === 'none' || lower === 'exit')) {
      const target =
        lower === 'here' || lower === 'this'
          ? activeWs
          : findWorkspace(dest, wsStore);
      if (!target) {
        ui.note(`No workspace "${dest}". /workspace list`);
        return 'ok';
      }
      targetId = target.id;
      label = target.name;
    }
    const fromScope = activeWorkspaceId();
    const saved = moveSessionWorkspace(session.id, targetId);
    if (!saved) {
      ui.note('Nothing to move.');
      return 'ok';
    }
    const leftScope = fromScope !== targetId && session.id === chatId;
    if (leftScope) {
      const next = listSessions({ workspaceId: fromScope, limit: 1 }).find((r) => r.id !== session.id);
      const note = `Moved chat into ${label}.`;
      if (next) openChat(loadSession(next.id), { skipPersist: true, note: `${note} Opened another chat here.` });
      else startBlankChat(note, { skipPersist: true });
      return 'save';
    }
    if (session.id === chatId) persist();
    syncHeader();
    ui.note(`Moved ${session.title || session.id} into ${label}`);
    return session.id === chatId ? 'save' : 'ok';
  };

  const handleSlash = async (line) => {
    const [rawCmd, ...rest] = line.slice(1).trim().split(/\s+/);
    const cmd = canonSlash(rawCmd);
    const arg = rest.join(' ');
    const rawLower = String(rawCmd || '').toLowerCase();
    switch (cmd) {
      case 'help':
        ui.note(slashHelp(arg, { ...settings, model, yolo: permissions.yolo }));
        return 'ok';
      case 'exit':
        return 'exit';
      case 'new':
      case 'clear':
        startBlankChat('Blank chat. Previous one stays in /chat list.');
        return 'save';
      case 'chat': {
        const sub = String(rest[0] || '').toLowerCase();
        const restArg = rest.slice(1).join(' ').trim();
        if (!sub || sub === 'list' || sub === 'ls') {
          ui.note(chatsNote());
          return 'ok';
        }
        if (sub === 'new' || sub === 'clear') {
          startBlankChat('Blank chat. Previous one stays in /chat list.');
          return 'save';
        }
        if (sub === 'all') {
          ui.note(
            activeWs
              ? 'In a workspace, /chat list only shows this workspace. /workspace exit for Global.'
              : 'In Global, /chat list only shows work with no workspace. /workspace use NAME to enter one.'
          );
          return 'ok';
        }
        if (sub === 'rm' || sub === 'remove' || sub === 'delete') {
          if (/^all$/i.test(restArg)) return deleteAllScopedChats();
          const found = resolveScopedChat(restArg);
          if (found.error) {
            ui.note(found.error);
            return 'ok';
          }
          return deleteChatById(found.session.id, found.session.title);
        }
        if (sub === 'rename') {
          const req = parseRenameRequest(restArg);
          if (req.show) {
            ui.note(chatTitle || 'New chat');
            return 'ok';
          }
          if (req.error) {
            ui.note(req.error);
            return 'ok';
          }
          return renameChat(req.session, req.title);
        }
        if (sub === 'move') {
          const req = parseMoveRequest(restArg);
          if (req.error) {
            ui.note(req.error);
            return 'ok';
          }
          return moveChatToDest(req.session, req.dest);
        }
        const found = resolveSessionRef(arg, scopeRefOpts());
        if (found.error) {
          ui.note(found.error);
          return 'ok';
        }
        if (found.session.id === chatId) {
          ui.note(`Already in ${chatTitle}`);
          return 'ok';
        }
        openChat(found.session);
        return 'save';
      }
      case 'workspace': {
        const sub = String(rest[0] || '').toLowerCase();
        const restArg = rest.slice(1).join(' ').trim();
        try {
          if (!sub || sub === 'status' || sub === 'show') {
            ui.note(formatWorkspaceStatus(wsStore, { cwd }));
            return 'ok';
          }
          if (sub === 'list' || sub === 'ls') {
            ui.note(formatWorkspaceList(wsStore));
            return 'ok';
          }
          if (sub === 'exit' || sub === 'leave' || sub === 'home') {
            if (!activeWs) {
              ui.note('Already in Global (no workspace). /workspace list');
              return 'ok';
            }
            leaveWorkspaceScope();
            return 'save';
          }
          if (sub === 'use' || sub === 'enter' || sub === 'switch') {
            if (!restArg) {
              ui.note('Usage: /workspace use NAME');
              return 'ok';
            }
            const rec = findWorkspace(restArg, wsStore);
            if (!rec) {
              ui.note(`No workspace "${restArg}". /workspace list`);
              return 'ok';
            }
            if (activeWs?.id === rec.id) {
              ui.note(`Already in workspace ${rec.name}`);
              return 'ok';
            }
            enterWorkspaceScope(rec);
            return 'save';
          }
          if (sub === 'add' || sub === 'new' || sub === 'create') {
            const name = rest[1];
            const root = rest.slice(2).join(' ').trim() || cwd;
            const rec = addWorkspace({ name, root }, wsStore);
            wsStore = loadWorkspaceStore();
            ui.note(
              `Added workspace ${rec.name} → ${shortWorkspacePath(rec.root)}\n` +
                `/workspace use ${rec.name} to enter · /workspace here to add+use cwd`
            );
            syncHeader();
            return 'ok';
          }
          if (sub === 'here') {
            const label =
              restArg ||
              path.basename(cwd) ||
              'workspace';
            let rec = findWorkspace(cwd, wsStore);
            if (!rec) {
              rec = addWorkspace({ name: label, root: cwd }, wsStore);
              wsStore = loadWorkspaceStore();
            }
            if (activeWs?.id === rec.id) {
              ui.note(`Already in workspace ${rec.name}`);
              return 'ok';
            }
            enterWorkspaceScope(rec, {
              note: `Workspace - ${rec.name}\nWorkspace Directory - ${shortWorkspacePath(rec.root)}`,
            });
            return 'save';
          }
          if (sub === 'move') {
            const dest = restArg || (activeWs ? 'here' : '');
            if (!dest) {
              ui.note('Usage: /workspace move NAME|global   (or /chat move NAME)');
              return 'ok';
            }
            if ((dest === 'here' || dest === 'this') && !activeWs) {
              ui.note('No active workspace. /workspace use NAME first, or /chat move NAME');
              return 'ok';
            }
            return moveChatToDest({ id: chatId, title: chatTitle }, dest);
          }
          if (sub === 'rm' || sub === 'remove') {
            let doomed = restArg ? findWorkspace(restArg, wsStore) : activeWs;
            if (!restArg && !activeWs) {
              ui.note(
                'Usage: /workspace rm NAME\n' +
                  'Or enter a workspace first, then bare /workspace rm.\n\n' +
                  formatWorkspaceList(wsStore)
              );
              return 'ok';
            }
            if (!doomed) {
              ui.note(`No workspace "${restArg}". /workspace list`);
              return 'ok';
            }
            const wasActive = activeWs?.id === doomed.id;
            persist();
            const removed = removeWorkspace(doomed.id, wsStore);
            const n = deleteWorkspaceSessions(removed.id);
            wsStore = loadWorkspaceStore();
            if (wasActive) {
              activeWs = null;
              cwd = homeCwd;
              const prev = loadLastSession({ workspaceId: '' });
              const note =
                n > 0
                  ? `Deleted workspace ${removed.name} and cleared ${n} from its history.`
                  : `Deleted workspace ${removed.name}.`;
              if (prev?.messages?.length) openChat(prev, { skipPersist: true, note });
              else startBlankChat(note, { skipPersist: true });
              refreshSystemPrompt();
              syncHeader();
              return 'save';
            }
            syncHeader();
            ui.note(
              n > 0
                ? `Deleted workspace ${removed.name} and cleared ${n} from its history.`
                : `Deleted workspace ${removed.name}.`
            );
            return 'ok';
          }
          // Bare name → use
          const rec = findWorkspace(sub + (restArg ? ` ${restArg}` : ''), wsStore) || findWorkspace(sub, wsStore);
          if (rec) {
            if (activeWs?.id === rec.id) {
              ui.note(`Already in workspace ${rec.name}`);
              return 'ok';
            }
            enterWorkspaceScope(rec);
            return 'save';
          }
          ui.note(slashHelp('workspace'));
          return 'ok';
        } catch (err) {
          ui.note(err?.message || String(err));
          return 'ok';
        }
      }
      case 'rename': {
        const req = parseRenameRequest(arg);
        if (req.show) {
          ui.note(chatTitle || 'New chat');
          return 'ok';
        }
        if (req.error) {
          ui.note(req.error);
          return 'ok';
        }
        return renameChat(req.session, req.title);
      }
      case 'delete': {
        if (/^all$/i.test(arg)) return deleteAllScopedChats();
        const target = resolveScopedChat(arg);
        if (target.error) {
          ui.note(target.error);
          return 'ok';
        }
        return deleteChatById(target.session.id, target.session.title);
      }
      case 'tools':
        ui.note(toolsBlock(mcp.tools()));
        return 'ok';
      case 'compact':
        messages = compactMessages(messages, { keep: 10 });
        ui.note('Compacted earlier turns.');
        return 'save';
      case 'terminal-setup': {
        try {
          const result = installTerminalSetup();
          ui.note(result.note || terminalSetupHelp());
        } catch (err) {
          ui.note(`${err?.message || String(err)}\n\n${terminalSetupHelp()}`);
        }
        return 'ok';
      }
      case 'model':
        if (arg === 'auto' || arg === 'unpin') {
          settings = patchSettings(settings, { modelPinned: false, router: true });
          routedModel = '';
          syncHeader();
          ui.note(
            'Model auto: the advisor classifies talk vs create and picks a catalog model each turn.'
          );
          return 'ok';
        }
        if (arg) {
          model = arg;
          settings = patchSettings(settings, { modelPinned: true });
          saveLastBracketModel(model);
          setActiveProviderModel(model);
          syncHeader();
          ui.note(`Model pinned to ${model}`);
          return 'save';
        }
        ui.note(
          `${modelIds.length ? modelIds.join(', ') : model}\nNow: ${
            settings.modelPinned ? `${model} (pinned)` : routedModel ? `auto → ${routedModel}` : 'auto'
          }`
        );
        return 'ok';
      case 'yolo': {
        const next =
          arg === 'on' || arg === 'true' || arg === '1'
            ? true
            : arg === 'off' || arg === 'false' || arg === '0'
              ? false
              : !permissions.yolo;
        permissions.setYolo(next);
        liveYolo = next;
        syncHeader();
        ui.note(next ? 'yolo on' : 'yolo off');
        return 'ok';
      }
      case 'mode':
      case 'plan':
      case 'ask':
      case 'agent':
      case 'auto': {
        const raw = String(rawCmd || '').toLowerCase();
        const token =
          raw === 'plan' || raw === 'ask' || raw === 'agent' || raw === 'auto'
            ? raw
            : String(arg || '').trim().toLowerCase();
        if (!token) {
          ui.note(slashHelp('mode', settings));
          return 'ok';
        }
        if (token === 'auto') {
          settings = patchSettings(settings, { modePinned: false, router: true });
          syncHeader();
          ui.note('Mode auto: advisor picks ask vs plan vs agent each turn.');
          return 'ok';
        }
        if (token !== 'ask' && token !== 'plan' && token !== 'agent') {
          ui.note(`Use /mode auto, ask, plan, or agent.\n\n${slashHelp('mode', settings)}`);
          return 'ok';
        }
        settings = patchSettings(settings, { agentMode: token, modePinned: true });
        syncHeader();
        ui.note(
          token === 'plan'
            ? 'Mode plan: read-only tools. Say yes in the chat to execute.'
            : token === 'ask'
              ? 'Mode ask: no tools.'
              : 'Mode agent: full tools.'
        );
        return 'ok';
      }
      case 'go':
        settings = patchSettings(settings, { agentMode: 'agent', modePinned: true });
        syncHeader();
        return 'go';
      case 'router':
        try {
          settings = patchSettings(settings, {
            router: parseBoolArg(arg, settings.router !== false),
          });
          syncHeader();
          ui.note(
            settingNote(
              'Router',
              settings.router ? 'on' : 'off',
              settings.router
                ? 'The smallest chat model in the catalog advises each turn. /model auto lets it switch models.'
                : 'Using the current model and the full tool list.'
            ) + `\n\n${settingsBlock(settings)}`
          );
        } catch (err) {
          ui.note(`${err?.message || String(err)}\n\n${slashHelp('router', settings)}`);
        }
        return 'ok';
      case 'rewind': {
        const rec = checkpoints?.rewind?.();
        if (!rec?.ok) {
          ui.note(rec?.error || 'No checkpoint to rewind.');
          return 'ok';
        }
        ui.note(`Rewound ${rec.id}\n${(rec.restored || []).join('\n')}`);
        return 'ok';
      }
      case 'checkpoints':
        ui.note(checkpoints?.describe?.() || 'No checkpoints in this chat.');
        return 'ok';
      case 'mcp':
        ui.note(mcp.describe());
        return 'ok';
      case 'agents': {
        const rows = blackboard?.listAgents?.() || [];
        const findings = (() => {
          try {
            return JSON.parse(blackboard?.read?.('findings') || '[]');
          } catch {
            return [];
          }
        })();
        const blurb =
          'A chat can spawn agents to do work for it; an agent can also keep running on its own task.';
        if (!rows.length && !findings.length) {
          ui.note(`${blurb}\nNo agents yet. The model can call spawn_agent / await_agents.`);
          return 'ok';
        }
        const agentLines = rows.length
          ? rows.map((a) => `${a.id}  ${a.status}  ${a.role}  ${String(a.task || '').slice(0, 60)}`)
          : ['(no agents)'];
        const findingLines = findings.length
          ? findings.slice(-8).map((f, i) => `${i + 1}. ${String(f.text || '').slice(0, 120)}`)
          : [];
        ui.note(
          [
            blurb,
            '',
            'Agents',
            ...agentLines,
            ...(findingLines.length ? ['', 'Findings', ...findingLines] : []),
          ].join('\n')
        );
        return 'ok';
      }
      case 'skills': {
        const list = loadSkills(cwd);
        ui.note(
          list.length
            ? skillsCatalog(list)
            : 'No skills. Add .scalattice/skills/*.md or ~/.config/scalattice/skills/.'
        );
        return 'ok';
      }
      case 'credits':
        try {
          ui.note(await creditsText());
          billing = await loadBilling(auth);
          syncHeader();
        } catch (err) {
          ui.error(err?.message || String(err));
        }
        return 'ok';
      case 'whoami':
        ui.note(
          bracketWhoamiText({
            keySource: auth?.keySource || '',
            lastFour: lastFourOf(auth?.apiKey),
            apiUrl: auth?.apiUrl || getActiveProvider()?.apiUrl || '',
          })
        );
        return 'ok';
      case 'api':
      case 'key':
      case 'provider': {
        // /key … → /api key … ; /provider … and /api … share the same handler.
        const words =
          rawLower === 'key' || rawLower === 'keys' ? ['key', ...rest] : rest;
        const sub = String(words[0] || 'list').toLowerCase();
        try {
          if (!sub || sub === 'list' || sub === 'ls' || sub === 'show') {
            // Bare /key (no verb) shows key status, not the endpoint list.
            if (rawLower === 'key' || rawLower === 'keys') {
              const { info, cloud } = await describeBracketKey(auth, { sessionSecret: auth.apiKey });
              ui.note(formatBracketKeyStatus(info, { cloud, sessionSecret: auth.apiKey }));
              return 'ok';
            }
            ui.note(formatProviderList());
            return 'ok';
          }
          if (sub === 'add') {
            const rec = addProvider({
              name: words[1],
              url: words[2],
            });
            ui.note(
              `Added ${rec.name} (${rec.id})\n${formatProviderSwitch(rec)}\n/api use ${rec.id}\nThen: /api key set SECRET`
            );
            return 'ok';
          }
          if (sub === 'key' || sub === 'keys') {
            const action = String(words[1] || 'show').toLowerCase();
            const known = ['show', 'status', 'set', 'new', 'create', 'roll', 'revoke'];
            const secretArg = known.includes(action)
              ? words.slice(2).join(' ').trim()
              : words.slice(1).join(' ').trim();
            const verb = known.includes(action)
              ? action
              : looksLikeProviderSecret(secretArg)
                ? 'set'
                : '';
            const refreshAfterKey = async () => {
              auth.needsKey = !auth.apiKey;
              catalog = [];
              try {
                if (auth.apiKey) {
                  catalog = await listModels({ apiUrl: auth.apiUrl, apiKey: auth.apiKey });
                }
              } catch {
                /* catalog optional */
              }
              modelIds = catalog.map((m) => m.id);
              if (!model || !modelIds.includes(model)) {
                model = pickDefaultModel(modelIds, getActiveProvider().model || loadLastBracketModel());
              }
              syncHeader();
            };
            if (!verb || verb === 'show' || verb === 'status') {
              if (action && !known.includes(action) && !verb) {
                ui.note(slashHelp('api'));
                return 'ok';
              }
              const { info, cloud } = await describeBracketKey(auth, { sessionSecret: auth.apiKey });
              ui.note(formatBracketKeyStatus(info, { cloud, sessionSecret: auth.apiKey }));
              return 'ok';
            }
            if (verb === 'set') {
              if (!secretArg) {
                ui.note(slashHelp('api'));
                return 'ok';
              }
              const rec = setActiveProviderKey(secretArg);
              auth.apiKey = secretArg;
              auth.keySource = isScalatticeProvider(rec) ? 'bracket.key' : 'provider';
              await refreshAfterKey();
              ui.note(formatSetResult(rec, secretArg));
              return 'ok';
            }
            if (verb === 'new' || verb === 'create') {
              const result = await createBracketKey(auth);
              auth.apiKey = result.secret;
              auth.keySource = result.envWins ? 'env' : 'bracket.key';
              await refreshAfterKey();
              ui.note(formatRollResult(result));
              return 'ok';
            }
            if (verb === 'roll') {
              const result = await rollBracketKey(auth, { sessionSecret: auth.apiKey });
              auth.apiKey = result.secret;
              auth.keySource = result.envWins ? 'env' : 'bracket.key';
              await refreshAfterKey();
              ui.note(formatRollResult(result));
              return 'ok';
            }
            if (verb === 'revoke') {
              const result = await revokeBracketKey(auth, { sessionSecret: auth.apiKey });
              auth.apiKey = isScalatticeProvider(getActiveProvider()) ? '' : providerKey();
              auth.keySource = '';
              await refreshAfterKey();
              ui.note(formatRevokeResult(result));
              return 'ok';
            }
            ui.note(slashHelp('api'));
            return 'ok';
          }
          if (sub === 'use' || sub === 'switch' || findProvider(sub)) {
            const ref = sub === 'use' || sub === 'switch' ? words[1] : sub;
            if (!ref) {
              ui.note(formatProviderList());
              return 'ok';
            }
            const rec = useProvider(ref);
            auth.apiUrl = rec.apiUrl;
            auth.apiKey = providerKey(rec, auth);
            auth.providerId = rec.id;
            auth.providerName = rec.name;
            auth.keySource = isScalatticeProvider(rec) ? auth.keySource : 'provider';
            settings = patchSettings(settings, { providerId: rec.id });
            catalog = [];
            try {
              if (auth.apiKey) catalog = await listModels({ apiUrl: auth.apiUrl, apiKey: auth.apiKey });
            } catch {
              /* catalog optional */
            }
            modelIds = catalog.map((m) => m.id);
            model = pickDefaultModel(modelIds, rec.model || loadLastBracketModel());
            if (model) {
              saveLastBracketModel(model);
              setActiveProviderModel(model);
            }
            syncHeader();
            ui.note(
              `${formatProviderSwitch(rec)}\nModel:    ${model || '(none)'}${
                auth.apiKey ? '' : '\nNo key. /api key set SECRET'
              }`
            );
            return 'save';
          }
          if (sub === 'url') {
            if (!words[1]) {
              ui.note(slashHelp('api'));
              return 'ok';
            }
            const rec = patchProvider(getActiveProvider().id, { url: words[1] });
            auth.apiUrl = rec.apiUrl;
            ui.note(formatProviderSwitch(rec));
            return 'ok';
          }
          if (sub === 'rm' || sub === 'remove' || sub === 'delete') {
            if (!words[1]) {
              ui.note(slashHelp('api'));
              return 'ok';
            }
            const rec = removeProvider(words[1]);
            ui.note(`Removed ${rec.name} (${rec.id})`);
            return 'ok';
          }
          ui.note(slashHelp('api'));
        } catch (err) {
          ui.error(err?.message || String(err));
        }
        return 'ok';
      }
      case 'settings':
        ui.note(settingsBlock(settings));
        return 'ok';
      case 'voice': {
        try {
          voice = parseVoiceArg(arg, voice);
        } catch (err) {
          ui.note(err?.message || String(err));
          return 'ok';
        }
        saveVoiceSettings(voice);
        if (!voice.enabled) {
          ui.note('Voice mode off.');
          return 'ok';
        }
        const rec = detectRecorder();
        if (!rec) {
          ui.note(
            `Voice mode enabled (${voice.mode}), but no recorder found.\n` +
              'Install sox (`rec`) or ffmpeg' +
              (process.platform === 'linux' ? ' (or arecord)' : '') +
              ', then hold/tap Space to dictate.\n' +
              'Transcription uses /v1/audio/transcriptions when available, else local whisper.'
          );
          return 'ok';
        }
        ui.note(
          `Voice mode enabled (${voice.mode}). ` +
            (voice.mode === 'tap' ? 'Tap Space to record, tap again to send.' : 'Hold Space to record.') +
            `\nDictation language: ${voice.language || 'en'}`
        );
        return 'ok';
      }
      case 'stream':
        try {
          settings = patchSettings(settings, { stream: parseBoolArg(arg, settings.stream) });
          syncHeader();
          ui.note(
            settingNote(
              'Stream',
              settings.stream ? 'on' : 'off',
              settings.stream
                ? 'Tokens arrive as they generate. Vet 1 and tier1 are required, so those are set.'
                : 'Wait for the full completion. You can raise /vet or /security.'
            ) + `\n\n${settingsBlock(settings)}`
          );
        } catch (err) {
          ui.note(`${err?.message || String(err)}\n\n${slashHelp('stream', settings)}`);
        }
        return 'ok';
      case 'think':
        try {
          settings = patchSettings(settings, { thinking: parseBoolArg(arg, settings.thinking) });
          syncHeader();
          ui.note(
            settingNote(
              'Thinking',
              settings.thinking ? 'on' : 'off',
              settings.thinking
                ? 'The model plans first. That plan shows as a muted think block.'
                : 'Skip the planning pass when the model honors the toggle.'
            ) + `\n\n${settingsBlock(settings)}`
          );
        } catch (err) {
          ui.note(`${err?.message || String(err)}\n\n${slashHelp('think', settings)}`);
        }
        return 'ok';
      case 'region':
        if (!arg) {
          ui.note(slashHelp('region', settings));
          return 'ok';
        }
        settings = patchSettings(settings, { region: arg });
        syncHeader();
        ui.note(settingNote('Region', settings.region, 'Where the job may run.') + `\n\n${settingsBlock(settings)}`);
        return 'ok';
      case 'vet':
        if (!arg) {
          ui.note(slashHelp('vet', settings));
          return 'ok';
        }
        settings = patchSettings(settings, { vet: Number(arg) });
        syncHeader();
        ui.note(
          settingNote(
            'Vet',
            String(settings.vet),
            settings.stream
              ? 'Streaming is on, so vet stays 1. /stream off first if you need 2 or 3.'
              : 'Replica checks before return. 2 or 3 turn streaming off.'
          ) + `\n\n${settingsBlock(settings)}`
        );
        return 'ok';
      case 'security':
        if (!arg) {
          ui.note(slashHelp('security', settings));
          return 'ok';
        }
        settings = patchSettings(settings, { security: arg });
        syncHeader();
        ui.note(
          settingNote(
            'Security',
            settings.security,
            settings.stream
              ? 'Streaming is on, so security stays tier1. /stream off first for tier2.5.'
              : 'tier2.5 is stricter and cannot stream.'
          ) + `\n\n${settingsBlock(settings)}`
        );
        return 'ok';
      default:
        ui.note(`Unknown slash command: /${cmd}. Try /help or /help ${cmd}.`);
        return 'ok';
    }
  };

  const runUserTurn = async (text, signal, attachments = []) => {
    if (!auth?.apiKey) {
      ui.note(
        'No working inference key yet.\nSet one:  /api key set slt_…\nOr mint (needs CLI login):  /api key new\nStatus:  /api key'
      );
      return false;
    }
    if (settings.modePinned && settings.agentMode === 'plan' && looksLikePlanApproval(text)) {
      settings = patchSettings(settings, { agentMode: 'agent', modePinned: true });
      syncHeader();
      ui.note('Executing the plan.');
    }
    const content = buildUserContent(text, { cwd, attachments });
    messages.push({ role: 'user', content });
    try {
      const out = await completeTurn({
        messages,
        model,
        auth,
        cwd,
        permissions,
        todos,
        maxTurns,
        settings,
        catalog,
        ui,
        mcp,
        checkpoints,
        backgrounds,
        blackboard,
        signal,
      });
      messages = out.messages;
      if (out?.model && !settings.modelPinned) {
        model = out.model;
        routedModel = out.model;
        syncHeader();
      }
      return true;
    } catch (err) {
      const last = messages[messages.length - 1];
      if (last?.role === 'user') {
        messages.pop();
      }
      if (err?.interrupted || /aborted|interrupted/i.test(err?.message || '')) {
        ui.note('Interrupted.');
      } else {
        ui.error(err?.message || String(err));
      }
      return false;
    }
  };

  const sendTurn = async (text, attachments = []) => {
    ui.user(text);
    const ac = new AbortController();
    ui.beginWork(() => ac.abort());
    try {
      return await runUserTurn(text, ac.signal, attachments);
    } finally {
      ui.endWork();
    }
  };

  ui.enter();
  let quitCli = false;
  const die = (code) => {
    try {
      ui.leave();
    } catch {
      /* ignore */
    }
    process.exit(code);
  };
  const onSigint = () => die(130);
  const onSigterm = () => die(143);
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  try {
    billing = await loadBilling(auth);
    ui.banner({
      cwd,
      ...headerBits(),
    });
    if (resumedChat) {
      ui.replay(messages);
      ui.note(`Continued ${chatTitle}`);
    }
    if (!auth.apiKey) {
      ui.note(
        auth.authNote ||
          'No inference key yet. Set one with /api key set slt_…  (or /api key new if you are logged in to mint).'
      );
    }

    let restore = '';
    if (launchImages.length) ui.attachImageFiles(launchImages);
    if (promptText) {
      const atts = ui.takeAttachments();
      const ok = await sendTurn(promptText, atts);
      persist();
      if (!ok) restore = promptText;
    }

    while (true) {
      let line;
      try {
        line = (await ui.readLine({ initial: restore })).trim();
        restore = '';
      } catch (err) {
        if (err?.interrupted) {
          quitCli = true;
          break;
        }
        throw err;
      }
      if (!line) continue;
      if (line.startsWith('/')) {
        const slashName = canonSlash(line.slice(1).trim().split(/\s+/)[0] || '');
        if (slashName !== 'exit') ui.user(line);
        let act = 'ok';
        try {
          act = await handleSlash(line);
        } catch (err) {
          ui.error(err?.message || String(err));
        }
        if (act === 'exit') {
          quitCli = true;
          break;
        }
        if (act === 'go') {
          persist();
          const ok = await sendTurn('Execute the plan now. Make the edits. Do not only restate the plan.');
          persist();
          if (!ok) restore = '';
          continue;
        }
        if (act === 'save') persist();
        continue;
      }
      const atts = ui.takeAttachments();
      const ok = await sendTurn(line, atts);
      persist();
      if (!ok) restore = line;
    }
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    persist();
    ui.leave();
    mcp.stop();
  }
  if (quitCli) process.exit(0);
}
