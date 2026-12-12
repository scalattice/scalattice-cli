const REGIONS = new Set(['auto', 'us', 'eu', 'ap']);
const SECURITIES = new Set(['tier1', 'tier2.5']);

function truthy(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'on' || s === 'yes';
}

function falsey(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return s === '0' || s === 'false' || s === 'off' || s === 'no';
}

function regionOf(raw, fallback = 'auto') {
  const v = String(raw || fallback).trim().toLowerCase();
  return REGIONS.has(v) ? v : fallback;
}

function securityOf(raw, fallback = 'tier1') {
  let v = String(raw || fallback).trim().toLowerCase();
  if (v === 'tier25' || v === '2.5' || v === 'tier2') v = 'tier2.5';
  if (v === 'tier-1' || v === '1') v = 'tier1';
  return SECURITIES.has(v) ? v : fallback;
}

function vetOf(raw, fallback = 1) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(3, Math.max(1, Math.floor(n)));
}

export function defaultSettings(flags = {}, env = process.env) {
  let stream = true;
  if (falsey(env.SCALATTICE_STREAM)) stream = false;
  if (truthy(env.SCALATTICE_STREAM)) stream = true;
  if (flags.stream === true) stream = true;
  if (flags.noStream) stream = false;

  let thinking = true;
  if (falsey(env.SCALATTICE_THINKING)) thinking = false;
  if (truthy(env.SCALATTICE_THINKING)) thinking = true;
  if (flags.think === true) thinking = true;
  if (flags.noThink) thinking = false;

  const region = regionOf(flags.region || env.SCALATTICE_REGION, 'auto');
  const vet = vetOf(flags.vet ?? env.SCALATTICE_VET_REPLICAS, 1);
  const security = securityOf(flags.security || env.SCALATTICE_SECURITY, 'tier1');

  const sandboxRaw = flags.sandbox || env.SCALATTICE_BRACKET_SANDBOX || 'off';
  const sandbox =
    String(sandboxRaw).trim().toLowerCase() === 'docker' ||
    String(sandboxRaw).trim().toLowerCase() === 'container'
      ? 'docker'
      : 'off';

  const seed = {
    stream,
    thinking,
    region,
    vet,
    security,
    router: true,
    agentMode: 'agent',
    sandbox,
    modelPinned: Boolean(flags.model) && String(flags.model).toLowerCase() !== 'auto',
    modePinned: false,
  };
  const patch = { thinking, region };
  if (flags.noStream || falsey(env.SCALATTICE_STREAM)) patch.stream = false;
  if (flags.stream === true || truthy(env.SCALATTICE_STREAM)) patch.stream = true;
  if (flags.noStream) patch.stream = false;
  if (flags.vet != null || env.SCALATTICE_VET_REPLICAS) patch.vet = vet;
  if (flags.security || env.SCALATTICE_SECURITY) patch.security = security;
  if (falsey(env.SCALATTICE_BRACKET_ROUTER) || flags.noRouter) patch.router = false;
  if (flags.router === true || truthy(env.SCALATTICE_BRACKET_ROUTER)) patch.router = true;
  if (flags.noRouter) patch.router = false;
  if (flags.model && String(flags.model).toLowerCase() !== 'auto') patch.modelPinned = true;
  if (flags.plan) {
    patch.agentMode = 'plan';
    patch.modePinned = true;
  }
  if (flags.ask) {
    patch.agentMode = 'ask';
    patch.modePinned = true;
  }
  if (flags.agent) {
    patch.agentMode = 'agent';
    patch.modePinned = true;
  }
  if (flags.sandbox != null || env.SCALATTICE_BRACKET_SANDBOX) patch.sandbox = sandbox;
  const modeFlag = String(flags.mode || '').trim().toLowerCase();
  if (modeFlag === 'auto') patch.modePinned = false;
  if (modeFlag === 'ask' || modeFlag === 'plan' || modeFlag === 'agent') {
    patch.agentMode = modeFlag;
    patch.modePinned = true;
  }
  return patchSettings(seed, patch);
}

export function patchSettings(current, patch) {
  const next = { ...current, ...patch };
  if (Number(patch.vet) > 1 || (patch.security && securityOf(patch.security, 'tier1') !== 'tier1')) {
    next.stream = false;
  }
  if (patch.stream === true) {
    next.stream = true;
    next.vet = 1;
    next.security = 'tier1';
  }
  if (next.stream) {
    next.vet = 1;
    next.security = 'tier1';
  }
  next.region = regionOf(next.region, 'auto');
  next.vet = vetOf(next.vet, 1);
  next.security = securityOf(next.security, 'tier1');
  next.stream = next.stream !== false;
  next.thinking = next.thinking !== false;
  next.router = next.router !== false;
  next.agentMode = ['ask', 'plan', 'agent'].includes(next.agentMode) ? next.agentMode : 'agent';
  next.modelPinned = Boolean(next.modelPinned);
  next.modePinned = Boolean(next.modePinned);
  return next;
}

/**
 * Per-request routing for Scalattice (`body.scalattice` / OpenAI `extra_body`).
 * Non-Scalattice providers get null (no field). Streaming forces vet 1 + tier1.
 */
export function routingScalattice(settings) {
  const s = settings || {};
  if (s.providerId && s.providerId !== 'scalattice') return null;
  const stream = s.stream !== false;
  return {
    region: regionOf(s.region, 'auto'),
    vetReplicas: stream ? 1 : vetOf(s.vet, 1),
    security: stream ? 'tier1' : securityOf(s.security, 'tier1'),
  };
}

/** @deprecated Routing belongs in body.scalattice; kept so callers do not send legacy headers. */
export function routingHeaders(_settings) {
  return {};
}

export function settingsLine(settings) {
  const s = settings || {};
  const stream = s.stream !== false;
  // model/mode live on the banner status line + footer — keep this to routing knobs only.
  if (s.providerId && s.providerId !== 'scalattice') {
    return [
      `provider ${s.providerId}`,
      `stream ${stream ? 'on' : 'off'}`,
      `think ${s.thinking === false ? 'off' : 'on'}`,
    ].join(' · ');
  }
  return [
    `stream ${stream ? 'on' : 'off'}`,
    `think ${s.thinking === false ? 'off' : 'on'}`,
    `region ${regionOf(s.region, 'auto')}`,
    `vet ${stream ? 1 : vetOf(s.vet, 1)}`,
    `security ${stream ? 'tier1' : securityOf(s.security, 'tier1')}`,
  ].join(' · ');
}

export function parseBoolArg(arg, current) {
  const v = String(arg || '').trim().toLowerCase();
  if (!v) return !current;
  if (['on', 'true', '1', 'yes'].includes(v)) return true;
  if (['off', 'false', '0', 'no'].includes(v)) return false;
  throw new Error('Use on or off');
}

/** Banner/footer: always labeled so bare "auto" is never ambiguous. */
export function formatModelLabel({ pinned, model, routed } = {}) {
  if (pinned) {
    const id = String(model || '').trim();
    return id ? `model: ${id}` : 'model: (none)';
  }
  const pick = String(routed || '').trim();
  return pick ? `model: auto → ${pick}` : 'model: auto';
}

/** Banner/footer agent mode — labeled like formatModelLabel. */
export function formatModeLabel({ pinned, mode } = {}) {
  if (pinned) {
    const m = String(mode || 'agent').trim() || 'agent';
    return `mode: ${m}`;
  }
  return 'mode: auto';
}
