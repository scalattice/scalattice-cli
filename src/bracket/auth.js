import { loadConfig } from '../config.js';
import { readStoredKey } from './key.js';
import { listModels } from './client.js';
import {
  getActiveProvider,
  isScalatticeProvider,
  providerKey,
} from './providers.js';
import {
  bracketAuthHint,
  isIncorrectApiKey,
  looksLikeInferenceKey,
  wrongKeyHint,
} from '../session.js';

async function inferenceKeyAccepted(apiUrl, apiKey) {
  try {
    await listModels({ apiUrl, apiKey });
    return true;
  } catch (err) {
    if (isIncorrectApiKey(err)) return false;
    return true;
  }
}

/** Placeholder auth for interactive setup (no working key yet). */
export function unresolvedBracketAuth(cfg = loadConfig()) {
  const rec = getActiveProvider();
  return {
    ...cfg,
    apiUrl: isScalatticeProvider(rec) ? cfg.apiUrl : rec.apiUrl,
    apiKey: '',
    keySource: '',
    authNote: '',
    needsKey: true,
    providerId: rec.id,
    providerName: rec.name,
  };
}

/**
 * Bracket auth is separate from CLI login.
 * Scalattice: env (SCALATTICE_API_KEY / OPENAI_API_KEY) or ~/.config/scalattice/bracket.key.
 * Other providers: their stored secret.
 * No auto-mint from Cloud session — set a key with `/api key set` or `scalattice bracket api key set`.
 */
export async function resolveBracketAuth(cfg = loadConfig(), { allowMissing = false } = {}) {
  const rec = getActiveProvider();
  if (!isScalatticeProvider(rec)) {
    const key = providerKey(rec, cfg);
    if (!key) {
      if (allowMissing) return unresolvedBracketAuth(cfg);
      throw new Error(
        `Provider "${rec.name}" has no API key.\nSet one:  scalattice bracket api key set SECRET\nOr inside Bracket:  /api key set SECRET`
      );
    }
    return {
      ...cfg,
      apiUrl: rec.apiUrl,
      apiKey: key,
      keySource: 'provider',
      providerId: rec.id,
      providerName: rec.name,
    };
  }

  const apply = (apiKey, keySource, authNote = '') => ({
    ...cfg,
    apiKey,
    keySource,
    authNote,
    needsKey: false,
    providerId: rec.id,
    providerName: rec.name,
  });

  if (cfg.apiKey && (cfg.apiKey.startsWith('slt_mgmt_') || cfg.apiKey.startsWith('slt_provider_'))) {
    throw new Error(wrongKeyHint(cfg.apiKey));
  }

  const envKey = looksLikeInferenceKey(cfg.apiKey) ? cfg.apiKey : '';
  const stored = readStoredKey();
  const candidates = [];
  if (envKey) candidates.push({ key: envKey, source: 'env' });
  if (stored && stored !== envKey) candidates.push({ key: stored, source: 'bracket.key' });

  if (!candidates.length) {
    if (allowMissing) return unresolvedBracketAuth(cfg);
    throw new Error(bracketAuthHint(cfg));
  }

  let envRejected = false;
  let fileRejected = false;
  for (const c of candidates) {
    if (await inferenceKeyAccepted(cfg.apiUrl, c.key)) {
      const note =
        envRejected && c.source === 'bracket.key'
          ? 'Ignored SCALATTICE_API_KEY / OPENAI_API_KEY (API rejected it). Using the saved Bracket key. Unset the env var so a dead secret cannot shadow the file.'
          : '';
      return apply(c.key, c.source, note);
    }
    if (c.source === 'env') envRejected = true;
    if (c.source === 'bracket.key') fileRejected = true;
  }

  if (allowMissing) {
    const auth = unresolvedBracketAuth(cfg);
    auth.authNote = envRejected
      ? 'SCALATTICE_API_KEY / OPENAI_API_KEY was rejected. Set a working key with /api key set slt_…'
      : fileRejected
        ? 'Saved bracket.key was rejected. Set a working key with /api key set slt_…'
        : 'No inference key yet. Set one with /api key set slt_…';
    return auth;
  }

  throw new Error(
    [
      'No working Bracket inference key.',
      envRejected
        ? 'SCALATTICE_API_KEY / OPENAI_API_KEY was rejected by the API.'
        : 'The saved bracket.key was rejected by the API.',
      '',
      'Set a developer key (slt_…) yourself:',
      '  export SCALATTICE_API_KEY=slt_…',
      '  scalattice bracket api key set slt_…',
      '  Or open Bracket and run:  /api key set slt_…',
      '  scalattice bracket api key new   # optional mint; needs CLI login for that step only',
    ].join('\n')
  );
}
