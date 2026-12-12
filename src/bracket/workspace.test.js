import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

function withDataDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-ws-'));
  const prev = process.env.SCALATTICE_DATA_DIR;
  process.env.SCALATTICE_DATA_DIR = dir;
  return fn(dir).finally(() => {
    if (prev == null) delete process.env.SCALATTICE_DATA_DIR;
    else process.env.SCALATTICE_DATA_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('workspace store add/use/exit/remove', async () => {
  await withDataDir(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-ws-root-'));
    try {
      const {
        addWorkspace,
        useWorkspace,
        exitWorkspace,
        removeWorkspace,
        getActiveWorkspace,
        loadWorkspaceStore,
        formatWorkspaceList,
        formatWorkspaceStatus,
      } = await import('./workspace.js');

      assert.match(formatWorkspaceStatus(), /Workspace - Global/);
      const rec = addWorkspace({ name: 'Demo', root });
      assert.equal(rec.name, 'Demo');
      assert.equal(path.resolve(rec.root), path.resolve(root));
      assert.equal(getActiveWorkspace(), null);

      useWorkspace('demo');
      assert.equal(getActiveWorkspace()?.id, rec.id);
      assert.match(formatWorkspaceStatus(), /Demo/);
      const listed = formatWorkspaceList();
      assert.match(listed, /  name\s+directory\s+id/);
      assert.match(listed, /\* Demo/);

      exitWorkspace();
      assert.equal(getActiveWorkspace(), null);
      assert.equal(loadWorkspaceStore().activeId, null);

      removeWorkspace('Demo');
      assert.equal(loadWorkspaceStore().workspaces.length, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test('deleteWorkspaceSessions removes chats and side data with the workspace', async () => {
  await withDataDir(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-ws-root-'));
    try {
      const { addWorkspace, removeWorkspace } = await import('./workspace.js');
      const {
        saveSession,
        listSessions,
        deleteWorkspaceSessions,
        sessionStoreDir,
        loadSession,
      } = await import('./session.js');
      const { dataDir } = await import('../config.js');
      const rec = addWorkspace({ name: 'App', root });
      const saved = saveSession({
        cwd: root,
        workspaceId: rec.id,
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'in workspace' },
        ],
      });
      const side = path.join(sessionStoreDir(), saved.id);
      const cps = path.join(dataDir(), 'bracket-checkpoints', saved.id);
      fs.mkdirSync(side, { recursive: true });
      fs.writeFileSync(path.join(side, 'blackboard.json'), '{"agents":{"a1":{"id":"a1"}}}');
      fs.mkdirSync(cps, { recursive: true });
      fs.writeFileSync(path.join(cps, 'cp1.json'), '{}');
      assert.equal(listSessions({ workspaceId: rec.id }).length, 1);
      const n = deleteWorkspaceSessions(rec.id);
      assert.equal(n, 1);
      assert.equal(listSessions({ workspaceId: rec.id }).length, 0);
      assert.equal(listSessions({ workspaceId: '' }).length, 0);
      assert.equal(loadSession(saved.id), null);
      assert.equal(fs.existsSync(side), false);
      assert.equal(fs.existsSync(cps), false);
      removeWorkspace(rec.id);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test('/workspace slash complete offers actions', async () => {
  const { completeSlash, slashHelp, canonSlash } = await import('./slash.js');
  assert.equal(canonSlash('ws'), 'workspace');
  const help = slashHelp('workspace');
  assert.match(help, /\/workspace use/);
  assert.match(help, /\/workspace exit/);
  assert.match(help, /\/workspace rm/);
  const empty = completeSlash('/workspace ', { workspaces: ['scalattice', 'docs'] });
  assert.ok(empty.matches.some((m) => m.includes('use')));
  assert.ok(empty.matches.some((m) => m.includes('exit')));
  assert.ok(empty.matches.some((m) => m.includes('rm')));
  assert.ok(!empty.matches.some((m) => m === '/workspace delete ' || m.endsWith(' delete ')));
  const use = completeSlash('/workspace use ', { workspaces: ['scalattice', 'docs'] });
  assert.ok(use.matches.some((m) => m.includes('scalattice')));
  const rm = completeSlash('/workspace rm ', { workspaces: ['scalattice', 'docs'] });
  assert.ok(rm.matches.some((m) => m.includes('scalattice')));
});
