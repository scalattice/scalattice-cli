import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inferTransport,
  mcpToolName,
  normalizeMcpServers,
  parseMcpToolName,
} from './mcpClient.js';

test('normalizeMcpServers accepts Claude map and array shapes', () => {
  const map = normalizeMcpServers({
    mcpServers: { fs: { command: 'npx', args: ['x'] } },
  });
  assert.equal(map.fs.command, 'npx');
  const arr = normalizeMcpServers([
    { name: 'remote', url: 'http://127.0.0.1:9/mcp', transport: 'http' },
  ]);
  assert.equal(arr.remote.url, 'http://127.0.0.1:9/mcp');
});

test('inferTransport prefers explicit then url then command', () => {
  assert.equal(inferTransport({ transport: 'sse', url: 'http://x' }), 'sse');
  assert.equal(inferTransport({ url: 'http://x' }), 'http');
  assert.equal(inferTransport({ command: 'npx' }), 'stdio');
});

test('mcp tool names round-trip', () => {
  const name = mcpToolName('github', 'search_repos');
  assert.equal(name, 'mcp__github__search_repos');
  assert.deepEqual(parseMcpToolName(name), { serverId: 'github', tool: 'search_repos' });
});
