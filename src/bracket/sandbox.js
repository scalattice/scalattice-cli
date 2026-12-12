import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';

const SECRET_ENV =
  /^(SCALATTICE_|OPENAI_|ANTHROPIC_|AWS_|AZURE_|GOOGLE_|GH_TOKEN|GITHUB_TOKEN|NPM_TOKEN|HF_TOKEN|HUGGINGFACE)/i;
const SECRET_SUFFIX = /(_API_KEY|_SECRET|_TOKEN|_PASSWORD|_PASS|_CREDENTIALS)$/i;

/** Strip secrets from an env object for tool subprocesses. */
export function scrubToolEnv(env = process.env, { allow = [] } = {}) {
  const allowSet = new Set((allow || []).map(String));
  const out = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (allowSet.has(key)) {
      out[key] = value;
      continue;
    }
    if (SECRET_ENV.test(key) || SECRET_SUFFIX.test(key)) continue;
    out[key] = value;
  }
  // Keep a minimal PATH so shells work.
  if (!out.PATH && env.PATH) out.PATH = env.PATH;
  if (!out.HOME && env.HOME) out.HOME = env.HOME;
  if (!out.USER && env.USER) out.USER = env.USER;
  if (!out.LANG && env.LANG) out.LANG = env.LANG;
  if (!out.TERM && env.TERM) out.TERM = env.TERM;
  return out;
}

export function normalizeSandboxMode(raw) {
  const v = String(raw || 'off').trim().toLowerCase();
  if (v === 'docker' || v === 'container') return 'docker';
  if (v === 'off' || v === '0' || v === 'false' || v === 'host' || v === '') return 'off';
  return 'off';
}

export function dockerAvailable() {
  try {
    execFileSync('docker', ['version', '--format', '{{.Server.Version}}'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 4000,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Spawn a shell command either on the host (scrubbed env) or inside Docker.
 * Returns a ChildProcess.
 */
export function spawnToolShell(command, { cwd, signal, sandbox = 'off', env } = {}) {
  const mode = normalizeSandboxMode(sandbox);
  const scrubbed = scrubToolEnv(env || process.env);
  const isWin = process.platform === 'win32';

  if (mode === 'docker') {
    if (isWin) throw new Error('Docker sandbox is not supported on Windows yet.');
    if (!dockerAvailable()) {
      throw new Error('Docker sandbox requested but `docker` is not available on PATH.');
    }
    const abs = cwd;
    // Workspace bind-mount; no docker socket; drop privileges where possible.
    const args = [
      'run',
      '--rm',
      '-i',
      '--network',
      'none',
      '--workdir',
      '/workspace',
      '-v',
      `${abs}:/workspace`,
      '--user',
      String(process.getuid?.() ?? 1000),
      'alpine:3.20',
      'sh',
      '-c',
      command,
    ];
    return spawn('docker', args, {
      cwd: abs,
      env: scrubbed,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  if (isWin) {
    return spawn('cmd.exe', ['/d', '/s', '/c', command], {
      cwd,
      env: scrubbed,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  return spawn('/bin/bash', ['-c', command], {
    cwd,
    env: scrubbed,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
