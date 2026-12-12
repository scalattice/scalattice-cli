import { cloudFetch } from './api.js';
import { configPath } from './config.js';

export function looksLikeInferenceKey(value) {
  const s = String(value || '').trim();
  if (!s.startsWith('slt_')) return false;
  if (s.startsWith('slt_mgmt_') || s.startsWith('slt_provider_')) return false;
  return s.length > 12;
}

export function sessionRefreshHint(cfg) {
  const cloud = cfg?.cloudUrl || 'https://scalattice.cloud';
  return [
    'Cloud session is missing or expired.',
    `Open ${cloud}/auth. If that tab is already signed in, Cloud shows a command to copy. Run it here.`,
    `That writes a session to ${configPath()}. Then try again.`,
  ].join('\n');
}

export function bracketAuthHint(cfg = {}) {
  const cloud = cfg?.cloudUrl || 'https://scalattice.cloud';
  return [
    'Bracket needs its own developer inference key (slt_…).',
    'CLI login (Cloud session) is separate and is not used to start Bracket.',
    'Not an account management key (slt_mgmt_…) and not a provider token (slt_provider_…).',
    '',
    'Set a key one of these ways:',
    '  export SCALATTICE_API_KEY=slt_…',
    '  scalattice bracket api key set slt_…',
    '  Open Bracket and run:  /api key set slt_…',
    `  Create a key at ${cloud}/account (developers keys), then set it as above.`,
    '  scalattice bracket api key new   # optional mint; needs CLI login for that step only',
  ].join('\n');
}

export function wrongKeyHint(value) {
  const s = String(value || '').trim();
  if (s.startsWith('slt_mgmt_')) {
    return 'That is an account management key (slt_mgmt_…). Bracket needs a developer inference key (slt_…).';
  }
  if (s.startsWith('slt_provider_')) {
    return 'That is a provider machine token (slt_provider_…). Bracket needs a developer inference key (slt_…).';
  }
  if (s && !looksLikeInferenceKey(s)) {
    return 'SCALATTICE_API_KEY is not a developer inference key (slt_…).';
  }
  return '';
}

export async function probeSession(cfg) {
  if (!cfg?.sessionToken) return null;
  try {
    return await cloudFetch(cfg, '/api/v1/account/me', { token: cfg.sessionToken });
  } catch {
    return null;
  }
}

export function isAuthFailure(err) {
  const status = err?.status;
  const msg = String(err?.message || '');
  return status === 401 || /invalid token|missing authentication|unauthor/i.test(msg);
}

/** Inference gateway (nginx) when the Bearer secret is unknown or revoked. */
export function isIncorrectApiKey(err) {
  const status = Number(err?.status);
  const msg = String(err?.message || '');
  if (status === 401) return true;
  return /\b401\b/.test(msg) && /incorrect api key|invalid api key|api key revoked/i.test(msg);
}
