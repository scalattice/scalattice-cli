import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Voice dictation for Bracket (Claude Code /voice parity).
 * Record locally → transcribe via OpenAI-compatible /v1/audio/transcriptions
 * or a local whisper binary when the API is unavailable.
 */

const HOLD_REPEAT_MS = 35;
const HOLD_WARMUP_COUNT = 3;

export function defaultVoiceSettings() {
  return {
    enabled: false,
    mode: 'hold', // hold | tap
    language: 'en',
  };
}

function voiceSettingsPath() {
  const base =
    process.env.SCALATTICE_CONFIG_DIR ||
    (process.platform === 'win32'
      ? path.join(process.env.APPDATA || os.homedir(), 'scalattice')
      : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'scalattice'));
  return path.join(base, 'bracket-voice.json');
}

export function loadVoiceSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(voiceSettingsPath(), 'utf8'));
    return {
      ...defaultVoiceSettings(),
      ...(raw && typeof raw === 'object' ? raw : {}),
    };
  } catch {
    return defaultVoiceSettings();
  }
}

export function saveVoiceSettings(settings) {
  const file = voiceSettingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify({ ...defaultVoiceSettings(), ...settings }, null, 2)}\n`, {
    mode: 0o600,
  });
}

export function parseVoiceArg(arg, current = defaultVoiceSettings()) {
  const v = String(arg || '').trim().toLowerCase();
  if (!v) {
    return { ...current, enabled: !current.enabled };
  }
  if (v === 'off' || v === 'false' || v === '0' || v === 'no') {
    return { ...current, enabled: false };
  }
  if (v === 'on' || v === 'true' || v === '1' || v === 'yes') {
    return { ...current, enabled: true };
  }
  if (v === 'hold' || v === 'tap') {
    return { ...current, enabled: true, mode: v };
  }
  throw new Error('Use /voice, /voice hold, /voice tap, or /voice off');
}

export function whichBin(names) {
  for (const name of names) {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (r.status === 0 && String(r.stdout || '').trim()) return name;
  }
  return null;
}

export function detectRecorder() {
  if (process.platform === 'darwin') {
    // sox `rec` is the usual macOS fallback Claude mentions; afrecord via sox preferred.
    if (whichBin(['rec'])) return { kind: 'sox-rec' };
    if (whichBin(['ffmpeg'])) return { kind: 'ffmpeg' };
    return null;
  }
  if (process.platform === 'win32') {
    if (whichBin(['ffmpeg'])) return { kind: 'ffmpeg' };
    return null;
  }
  if (whichBin(['arecord'])) return { kind: 'arecord' };
  if (whichBin(['rec'])) return { kind: 'sox-rec' };
  if (whichBin(['ffmpeg'])) return { kind: 'ffmpeg' };
  return null;
}

function wavPath() {
  const dir = path.join(os.tmpdir(), 'scalattice-bracket-voice');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `dictation-${process.pid}-${Date.now()}.wav`);
}

/**
 * Start recording to a WAV file. Returns { file, stop() -> Promise<file|null> }.
 */
export function startRecording({ sampleRate = 16000 } = {}) {
  const file = wavPath();
  const rec = detectRecorder();
  if (!rec) {
    const err = new Error(
      'Voice mode needs a microphone recorder. Install sox (`rec`) or ffmpeg' +
        (process.platform === 'linux' ? ' (or arecord from alsa-utils)' : '') +
        '.',
    );
    err.code = 'no_recorder';
    throw err;
  }

  let child;
  if (rec.kind === 'arecord') {
    child = spawn('arecord', ['-q', '-f', 'S16_LE', '-r', String(sampleRate), '-c', '1', file], {
      stdio: 'ignore',
    });
  } else if (rec.kind === 'sox-rec') {
    child = spawn('rec', ['-q', '-r', String(sampleRate), '-c', '1', file], { stdio: 'ignore' });
  } else {
    let args;
    if (process.platform === 'darwin') {
      args = ['-y', '-f', 'avfoundation', '-i', ':0', '-ac', '1', '-ar', String(sampleRate), file];
    } else if (process.platform === 'win32') {
      args = ['-y', '-f', 'dshow', '-i', 'audio=default', '-ac', '1', '-ar', String(sampleRate), file];
    } else {
      args = ['-y', '-f', 'alsa', '-i', 'default', '-ac', '1', '-ar', String(sampleRate), file];
    }
    child = spawn('ffmpeg', args, { stdio: 'ignore' });
  }

  let stopped = false;
  const stop = () =>
    new Promise((resolve) => {
      if (stopped) {
        resolve(fs.existsSync(file) ? file : null);
        return;
      }
      stopped = true;
      const finish = () => {
        try {
          if (fs.existsSync(file) && fs.statSync(file).size > 44) resolve(file);
          else resolve(null);
        } catch {
          resolve(null);
        }
      };
      try {
        child.once('exit', finish);
        child.kill('SIGINT');
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            /* ignore */
          }
          finish();
        }, 1500);
      } catch {
        finish();
      }
    });

  return { file, stop, child };
}

async function transcribeViaApi(file, { auth, language } = {}) {
  if (!auth?.apiKey) return null;
  const buf = fs.readFileSync(file);
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'audio/wav' }), path.basename(file));
  form.append('model', 'whisper-1');
  if (language) form.append('language', language);

  try {
    const base = String(auth.apiUrl || '').replace(/\/+$/, '');
    const res = await fetch(`${base}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.apiKey}` },
      body: form,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return String(data?.text || '').trim() || null;
  } catch {
    return null;
  }
}

function transcribeLocal(file, { language } = {}) {
  const whisper = whichBin(['whisper', 'whisper.cpp', 'whisper-cpp', 'main']);
  // Prefer openai-whisper CLI
  if (whichBin(['whisper'])) {
    const outDir = path.dirname(file);
    const r = spawnSync(
      'whisper',
      [file, '--model', 'base', '--output_format', 'txt', '--output_dir', outDir, ...(language ? ['--language', language] : [])],
      { encoding: 'utf8', timeout: 120_000 },
    );
    if (r.status === 0) {
      const txt = file.replace(/\.wav$/i, '.txt');
      if (fs.existsSync(txt)) return fs.readFileSync(txt, 'utf8').trim();
    }
  }
  // whisper.cpp style
  for (const bin of ['whisper-cli', 'whisper.cpp', 'whisper-cpp']) {
    if (!whichBin([bin])) continue;
    const r = spawnSync(bin, ['-f', file, '-nt', ...(language ? ['-l', language] : [])], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (r.status === 0 && String(r.stdout || '').trim()) {
      return String(r.stdout)
        .split('\n')
        .map((l) => l.replace(/^\[[^\]]+]\s*/, '').trim())
        .filter(Boolean)
        .join(' ')
        .trim();
    }
  }
  return null;
}

export async function transcribeFile(file, { auth, language = 'en' } = {}) {
  if (!file || !fs.existsSync(file)) return '';
  const viaApi = await transcribeViaApi(file, { auth, language });
  if (viaApi) return viaApi;
  const local = transcribeLocal(file, { language });
  if (local) return local;
  const err = new Error(
    'Could not transcribe audio. Point Bracket at an OpenAI-compatible /v1/audio/transcriptions endpoint, or install whisper.',
  );
  err.code = 'no_stt';
  throw err;
}

/**
 * Detect Space hold via key-repeat (Claude Code technique).
 * Call onSpaceEvent({ kind:'down'|'char', at }) from the TUI.
 */
export function createHoldDetector({
  warmupCount = HOLD_WARMUP_COUNT,
  repeatMs = HOLD_REPEAT_MS,
  onWarmup,
  onStart,
  onEnd,
} = {}) {
  let armed = false;
  let count = 0;
  let lastAt = 0;
  let timer = null;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  return {
    reset() {
      armed = false;
      count = 0;
      lastAt = 0;
      clearTimer();
    },
    /** @returns {'ignore'|'warmup'|'start'|'eat'} */
    onSpace() {
      const now = Date.now();
      const gap = now - lastAt;
      lastAt = now;
      clearTimer();
      timer = setTimeout(() => {
        if (armed) {
          armed = false;
          count = 0;
          onEnd?.();
        } else {
          count = 0;
        }
      }, Math.max(120, repeatMs * 4));

      if (!armed) {
        count += 1;
        if (count === 1) {
          onWarmup?.();
          return 'warmup';
        }
        if (count < warmupCount) return 'eat';
        if (gap > repeatMs * 6) {
          count = 1;
          onWarmup?.();
          return 'warmup';
        }
        armed = true;
        onStart?.();
        return 'start';
      }
      return 'eat';
    },
    get recording() {
      return armed;
    },
  };
}

export { HOLD_REPEAT_MS, HOLD_WARMUP_COUNT };
