import assert from 'node:assert/strict';
import test from 'node:test';
import { createDualDecoder, encodeContentLength, encodeNdjson } from './stdioFrame.js';

test('encodeNdjson appends a newline', () => {
  assert.equal(encodeNdjson({ a: 1 }), '{"a":1}\n');
});

test('dual decoder reads NDJSON', () => {
  const got = [];
  const d = createDualDecoder((msg) => got.push(msg));
  d.push(Buffer.from('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n'));
  assert.deepEqual(got, [{ jsonrpc: '2.0', id: 1, result: { ok: true } }]);
});

test('dual decoder reads Content-Length frames', () => {
  const got = [];
  const d = createDualDecoder((msg) => got.push(msg));
  const frame = encodeContentLength({ jsonrpc: '2.0', id: 2, result: { n: 3 } });
  d.push(frame.slice(0, 10));
  d.push(frame.slice(10));
  assert.deepEqual(got, [{ jsonrpc: '2.0', id: 2, result: { n: 3 } }]);
});

test('dual decoder handles split NDJSON lines', () => {
  const got = [];
  const d = createDualDecoder((msg) => got.push(msg));
  d.push(Buffer.from('{"id":1,'));
  d.push(Buffer.from('"result":true}\n{"id":2,"result":false}\n'));
  assert.deepEqual(got, [
    { id: 1, result: true },
    { id: 2, result: false },
  ]);
});
