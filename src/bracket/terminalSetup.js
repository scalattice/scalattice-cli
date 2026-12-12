import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** VS Code / Cursor: Shift+Enter → literal LF (Bracket treats \\n as newline). */
const SHIFT_ENTER_BINDING = {
  key: 'shift+enter',
  command: 'workbench.action.terminal.sendSequence',
  args: { text: '\n' },
  when: 'terminalFocus',
};

function candidateKeybindingPaths() {
  const home = os.homedir();
  const out = [];
  if (process.platform === 'darwin') {
    out.push(
      path.join(home, 'Library/Application Support/Cursor/User/keybindings.json'),
      path.join(home, 'Library/Application Support/Code/User/keybindings.json')
    );
  } else if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(home, 'AppData/Roaming');
    out.push(
      path.join(base, 'Cursor/User/keybindings.json'),
      path.join(base, 'Code/User/keybindings.json')
    );
  } else {
    out.push(
      path.join(home, '.config/Cursor/User/keybindings.json'),
      path.join(home, '.config/Code/User/keybindings.json')
    );
  }
  return out;
}

function pickKeybindingFile() {
  const term = String(process.env.TERM_PROGRAM || '').toLowerCase();
  const paths = candidateKeybindingPaths();
  const preferCursor = term === 'vscode' || process.env.CURSOR_TRACE_ID || process.env.VSCODE_IPC_HOOK;
  const ordered = preferCursor
    ? [...paths.filter((p) => /Cursor/i.test(p)), ...paths.filter((p) => !/Cursor/i.test(p))]
    : paths;
  for (const p of ordered) {
    if (fs.existsSync(p)) return p;
  }
  // Default to Cursor path even if missing — we'll create it.
  return ordered[0] || paths[0];
}

function readBindings(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    const trimmed = raw.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed.replace(/^\s*\/\/.*$/gm, ''));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function alreadyHasShiftEnter(bindings) {
  return (bindings || []).some(
    (b) =>
      b &&
      String(b.key || '').toLowerCase() === 'shift+enter' &&
      String(b.command || '') === 'workbench.action.terminal.sendSequence' &&
      String(b.args?.text || '') === '\n'
  );
}

/**
 * Install Shift+Enter → newline for Cursor / VS Code integrated terminals.
 * Same idea as Claude Code `/terminal-setup`.
 */
export function installTerminalSetup() {
  const file = pickKeybindingFile();
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const bindings = readBindings(file);
  if (alreadyHasShiftEnter(bindings)) {
    return {
      ok: true,
      already: true,
      path: file,
      note:
        `Shift+Enter is already mapped to newline in:\n  ${file}\n` +
        'Enter still sends. Ctrl+J also inserts a newline in any terminal.',
    };
  }
  const next = [SHIFT_ENTER_BINDING, ...bindings];
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  return {
    ok: true,
    already: false,
    path: file,
    note:
      `Mapped Shift+Enter → newline for the integrated terminal:\n  ${file}\n` +
      'Reload the window (or open a new terminal) for it to apply.\n' +
      'Enter still sends. Ctrl+J also inserts a newline in any terminal.',
  };
}

export function terminalSetupHelp() {
  return [
    'Enter sends. Shift+Enter / Ctrl+J insert a newline (Claude Code style).',
    '',
    'Ghostty, Kitty, iTerm2, WezTerm, Warp, and recent Windows Terminal usually',
    'report Shift+Enter without setup. Cursor / VS Code often need a keybinding.',
    '',
    'Run /terminal-setup once to install Shift+Enter → newline for Cursor/VS Code.',
  ].join('\n');
}
