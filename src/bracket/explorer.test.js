import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildExplorerRows } from './explorer.js';

test('explorer nests chats and agents under workspaces', () => {
  const rows = buildExplorerRows({
    workspaces: [
      { id: 'ws1', name: 'App', root: '/tmp/app' },
      { id: 'ws2', name: 'Docs', root: '/tmp/docs' },
    ],
    activeWorkspaceId: 'ws1',
    currentChatId: 'c-app',
    currentChatTitle: 'Ship it',
    listChats: (wid) => {
      if (wid === '') return [{ id: 'c-home', title: 'Home note' }];
      if (wid === 'ws1') return [{ id: 'c-app', title: 'Ship it' }];
      return [];
    },
    agentsForChat: (id) =>
      id === 'c-app'
        ? [{ id: 'a1', role: 'coder', status: 'running', task: 'fix tests' }]
        : [],
  });

  const kinds = rows.map((r) => `${r.kind}:${r.title}`);
  assert.ok(kinds[0].startsWith('workspace:Global'));
  assert.ok(kinds.includes('chat:Home note'));
  assert.ok(kinds.includes('workspace:App'));
  assert.ok(kinds.includes('chat:Ship it'));
  assert.ok(kinds.some((k) => k.startsWith('agent:coder')));
  assert.equal(rows.find((r) => r.id === 'c-app')?.current, true);
  assert.equal(rows.find((r) => r.kind === 'workspace' && r.workspaceId === 'ws1')?.current, true);
  assert.equal(rows.find((r) => r.kind === 'workspace' && r.workspaceId === '')?.current, false);
});
