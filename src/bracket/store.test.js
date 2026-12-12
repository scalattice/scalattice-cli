import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

function withDataDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-chats-'));
  const prev = process.env.SCALATTICE_DATA_DIR;
  process.env.SCALATTICE_DATA_DIR = dir;
  return fn(dir).finally(() => {
    if (prev == null) delete process.env.SCALATTICE_DATA_DIR;
    else process.env.SCALATTICE_DATA_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('saves, lists, switches, and deletes chats by workspace scope', async () => {
  await withDataDir(async () => {
    const {
      saveSession,
      listSessions,
      loadLastSession,
      resolveSessionRef,
      deleteSession,
      formatSessionList,
      titleFromMessages,
      contentText,
      moveSessionWorkspace,
      renameSession,
    } = await import('./session.js');

    assert.equal(titleFromMessages([{ role: 'user', content: 'fix the tests please' }]), 'fix the tests please');
    assert.equal(contentText({ role: 'user', content: [{ type: 'text', text: 'hi' }] }), 'hi');

    const a = saveSession({
      cwd: '/tmp/ws-a',
      workspaceId: '',
      model: 'qwen-3-coder-30b-a3b',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'fix the failing tests' },
        { role: 'assistant', content: 'done' },
      ],
    });
    assert.match(a.id, /^c/);
    assert.equal(a.title, 'fix the failing tests');
    assert.equal(a.workspaceId, '');
    const last = loadLastSession({ workspaceId: '' });
    assert.equal(last.id, a.id);

    const b = saveSession({
      cwd: '/tmp/ws-a',
      workspaceId: '',
      model: 'qwen-3-8b',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'add streaming' },
      ],
    });
    const listed = listSessions({ workspaceId: '', limit: 30 });
    assert.equal(listed[0].id, b.id);
    assert.equal(listed.length, 2);

    const byNum = resolveSessionRef('2', { workspaceId: '' });
    assert.equal(byNum.session.id, a.id);
    const byTitle = resolveSessionRef('streaming', { workspaceId: '' });
    assert.equal(byTitle.session.id, b.id);

    const project = saveSession({
      cwd: '/tmp/proj',
      workspaceId: 'proj-1',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'project workspace chat' },
      ],
    });
    assert.equal(listSessions({ workspaceId: '' }).length, 2);
    assert.equal(listSessions({ workspaceId: 'proj-1' }).length, 1);
    assert.equal(listSessions({ workspaceId: 'proj-1' })[0].id, project.id);
    assert.ok(listSessions({ any: true }).length >= 3);

    const hidden = resolveSessionRef('project', { workspaceId: '' });
    assert.match(hidden.error, /No match for project/);
    const inProj = resolveSessionRef('1', { workspaceId: 'proj-1' });
    assert.equal(inProj.session.id, project.id);

    const allHint = resolveSessionRef('all', { workspaceId: '' });
    assert.match(allHint.error, /Global/i);

    const text = formatSessionList(listed, b.id);
    assert.match(text, /#\s+id\s+title\s+updated/);
    assert.match(text, /\* *1/);
    assert.match(text, /add streaming/);
    assert.doesNotMatch(text, /[\u2014\u2013]/);

    const renamed = renameSession(b.id, 'streaming plan');
    assert.equal(renamed.title, 'streaming plan');
    assert.equal(renamed.updatedAt, b.updatedAt);

    const moved = moveSessionWorkspace(b.id, 'proj-1');
    assert.equal(moved.workspaceId, 'proj-1');
    assert.equal(moved.updatedAt, renamed.updatedAt);
    assert.equal(listSessions({ workspaceId: '' }).length, 1);
    assert.equal(listSessions({ workspaceId: 'proj-1' }).length, 2);

    assert.equal(deleteSession(a.id, { workspaceId: '' }), true);
    assert.equal(listSessions({ workspaceId: '' }).length, 0);
  });
});

test('two chats saved in the same millisecond still list newest first', async () => {
  await withDataDir(async () => {
    const { saveSession, listSessions } = await import('./session.js');
    const first = saveSession({
      cwd: '/tmp/ws',
      workspaceId: '',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'first chat' },
      ],
    });
    const second = saveSession({
      cwd: '/tmp/ws',
      workspaceId: '',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'second chat' },
      ],
    });
    assert.notEqual(first.updatedAt, second.updatedAt);
    assert.ok(String(second.updatedAt) > String(first.updatedAt));
    assert.equal(listSessions({ workspaceId: '' })[0].id, second.id);
  });
});

test('opening a chat without new messages does not reorder by recency', async () => {
  await withDataDir(async () => {
    const { saveSession, listSessions, loadSession } = await import('./session.js');
    const older = saveSession({
      cwd: '/tmp/ws',
      workspaceId: '',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'first chat' },
      ],
    });
    await new Promise((r) => setTimeout(r, 5));
    const newer = saveSession({
      cwd: '/tmp/ws',
      workspaceId: '',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'second chat' },
      ],
    });
    assert.equal(listSessions({ workspaceId: '' })[0].id, newer.id);

    // Re-save older (as on open/switch) — order must stay newer-first.
    const loaded = loadSession(older.id);
    saveSession({ ...loaded, title: loaded.title });
    assert.equal(listSessions({ workspaceId: '' })[0].id, newer.id);

    // A real new message bumps recency.
    saveSession({
      ...loaded,
      messages: [...loaded.messages, { role: 'user', content: 'follow up' }],
    });
    assert.equal(listSessions({ workspaceId: '' })[0].id, older.id);
  });
});
