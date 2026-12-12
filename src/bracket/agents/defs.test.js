import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_AGENTS, resolveAgentDef } from './defs.js';
import { isParallelSafeTool } from './parallel.js';
import { createBlackboard } from './blackboard.js';

test('builtin agents include coder and researcher', () => {
  assert.ok(BUILTIN_AGENTS.coder);
  assert.ok(BUILTIN_AGENTS.researcher);
  assert.equal(resolveAgentDef(BUILTIN_AGENTS, 'researcher').mode, 'plan');
});

test('parallel-safe tools include spawn and reads', () => {
  assert.equal(isParallelSafeTool('spawn_agent'), true);
  assert.equal(isParallelSafeTool('read_file'), true);
  assert.equal(isParallelSafeTool('write_file'), false);
});

test('blackboard stores findings', () => {
  const board = createBlackboard();
  board.publishFinding('leak in auth');
  const raw = board.read('findings');
  assert.match(raw, /leak in auth/);
});
