import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeSandboxMode, scrubToolEnv } from './sandbox.js';

test('scrubToolEnv strips Scalattice and API key secrets', () => {
  const scrubbed = scrubToolEnv({
    PATH: '/usr/bin',
    HOME: '/home/u',
    SCALATTICE_API_KEY: 'slt_secret',
    SCALATTICE_SESSION_TOKEN: 'tok',
    OPENAI_API_KEY: 'sk',
    MY_API_KEY: 'x',
    FOO: 'bar',
  });
  assert.equal(scrubbed.FOO, 'bar');
  assert.equal(scrubbed.PATH, '/usr/bin');
  assert.equal(scrubbed.SCALATTICE_API_KEY, undefined);
  assert.equal(scrubbed.OPENAI_API_KEY, undefined);
  assert.equal(scrubbed.MY_API_KEY, undefined);
});

test('normalizeSandboxMode', () => {
  assert.equal(normalizeSandboxMode('docker'), 'docker');
  assert.equal(normalizeSandboxMode('container'), 'docker');
  assert.equal(normalizeSandboxMode('off'), 'off');
  assert.equal(normalizeSandboxMode('host'), 'off');
  assert.equal(normalizeSandboxMode('weird'), 'off');
});
