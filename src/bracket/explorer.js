import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../config.js';
import { listSessions } from './session.js';
import { listWorkspaces, normalizeWorkspaceId } from './workspace.js';

/** Read agents persisted on a chat's blackboard (no live runtime needed). */
export function listAgentsForChat(chatId) {
  const id = String(chatId || '').trim();
  if (!id) return [];
  try {
    const file = path.join(dataDir(), 'bracket-sessions', id, 'blackboard.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const agents = raw?.agents && typeof raw.agents === 'object' ? Object.values(raw.agents) : [];
    return agents
      .filter((a) => a && a.id)
      .map((a) => ({
        id: String(a.id),
        role: String(a.role || 'agent'),
        status: String(a.status || ''),
        task: String(a.task || ''),
      }));
  } catch {
    return [];
  }
}

function namedWorkspaces(workspaces, activeWorkspaceId) {
  if (workspaces && Array.isArray(workspaces.workspaces)) {
    return listWorkspaces(workspaces);
  }
  if (Array.isArray(workspaces)) {
    return listWorkspaces({
      activeId: activeWorkspaceId || null,
      workspaces,
    });
  }
  return listWorkspaces();
}

/**
 * Flat explorer rows for the sidebar:
 *   workspace → chat → agent
 */
export function buildExplorerRows({
  workspaces = [],
  activeWorkspaceId = '',
  currentChatId = '',
  currentChatTitle = '',
  currentWorkspaceId,
  agentsForChat = listAgentsForChat,
  listChats = (workspaceId) => listSessions({ workspaceId, limit: 80 }),
} = {}) {
  const active = normalizeWorkspaceId(activeWorkspaceId);
  const curWs =
    currentWorkspaceId !== undefined ? normalizeWorkspaceId(currentWorkspaceId) : active;
  const rows = [];
  const named = namedWorkspaces(workspaces, activeWorkspaceId);
  const scopes = [{ id: '', name: 'Global' }, ...named.map((w) => ({ id: w.id, name: w.name }))];

  for (const scope of scopes) {
    const wid = normalizeWorkspaceId(scope.id);
    rows.push({
      kind: 'workspace',
      id: wid || 'global',
      workspaceId: wid,
      title: scope.name,
      depth: 0,
      current: wid === active,
      openable: true,
    });

    let chats = listChats(wid);
    if (currentChatId && curWs === wid && !chats.some((c) => c.id === currentChatId)) {
      chats = [
        { id: currentChatId, title: currentChatTitle || 'New chat', workspaceId: wid },
        ...chats,
      ];
    }

    for (const chat of chats) {
      const chatCurrent = Boolean(currentChatId) && chat.id === currentChatId;
      rows.push({
        kind: 'chat',
        id: chat.id,
        workspaceId: wid,
        title: chat.title || 'New chat',
        depth: 1,
        current: chatCurrent,
        openable: true,
      });

      const agents = typeof agentsForChat === 'function' ? agentsForChat(chat.id) : [];
      for (const ag of agents) {
        const label = [ag.role, ag.status].filter(Boolean).join(' · ') || ag.id;
        const task = ag.task ? ` — ${String(ag.task).slice(0, 28)}` : '';
        rows.push({
          kind: 'agent',
          id: ag.id,
          chatId: chat.id,
          workspaceId: wid,
          title: `${label}${task}`,
          depth: 2,
          current: false,
          openable: true,
        });
      }
    }
  }

  return rows;
}
