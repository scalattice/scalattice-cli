import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { test } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../bin/scalattice.js');

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, SCALATTICE_CONFIG_DIR: '/tmp/scalattice-cli-test-empty', SCALATTICE_NO_UPDATE: '1' },
  });
}

test('scalattice --help still documents login and mcp', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /scalattice-cli is the same command/);
  assert.match(r.stdout, /scalattice login/);
  assert.match(r.stdout, /scalattice mcp/);
  assert.match(r.stdout, /scalattice update/);
  assert.match(r.stdout, /scalattice bracket/);
  assert.match(r.stdout, /scalattice bracket api/);
  assert.doesNotMatch(r.stdout, /scalattice agent\b/);
});

test('scalattice bracket --help names Bracket', () => {
  const r = run(['bracket', '--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /coding harness/);
  assert.doesNotMatch(r.stdout, /scalattice-agent/);
  assert.match(r.stdout, /--yolo/);
  assert.match(r.stdout, /--stream/);
  assert.match(r.stdout, /--think/);
  assert.match(r.stdout, /--router/);
  assert.match(r.stdout, /\/mode/);
  assert.match(r.stdout, /--region/);
  assert.match(r.stdout, /\/help \[command\]/);
  assert.match(r.stdout, /\/chat/);
  assert.match(r.stdout, /\/tools/);
  assert.match(r.stdout, /\/api/);
  assert.match(r.stdout, /\/delete/);
  assert.doesNotMatch(r.stdout, /\/forget/);
  assert.match(r.stdout, /bracket api/);
  assert.match(r.stdout, /Tab completes/);
});

test('banner names Scalattice Bracket and can show credits', async () => {
  const { renderBanner } = await import('./tui.js');
  const prev = process.env.SCALATTICE_BRACKET_LOGO;
  process.env.SCALATTICE_BRACKET_LOGO = 'cells';
  try {
    const text = renderBanner({
      cwd: '/tmp/ws',
      model: 'qwen-3-coder-30b-a3b',
      yolo: false,
      email: 'dev@example.com',
      columns: 120,
      credits: ['Wallet $12.34 · spent $1.00', 'qwen-3-coder-30b-a3b unlimited'],
      policy: 'stream on · think on · region auto · vet 1 · security tier1',
    });
    assert.match(text, /Scalattice Bracket/);
    assert.match(text, /BRACKET/);
    assert.match(text, /\/tmp\/ws/);
    assert.match(text, /dev@example.com/);
    assert.match(text, /Wallet \$12\.34/);
    assert.match(text, /stream on · think on · region auto · vet 1 · security tier1/);
    assert.match(text, /[\u2800-\u28FF]/);
    assert.doesNotMatch(text, /\[ \]\s+Scalattice Bracket/);
    assert.doesNotMatch(text, /coding harness/);
    assert.doesNotMatch(text, /38;2;34;211;238/);
  } finally {
    if (prev === undefined) delete process.env.SCALATTICE_BRACKET_LOGO;
    else process.env.SCALATTICE_BRACKET_LOGO = prev;
  }
});

test('intro stays a fixed block above the transcript', async () => {
  const { renderIntro, introRowCount } = await import('./tui.js');
  const meta = { cwd: '/tmp/ws', model: 'qwen-3-coder-30b-a3b', yolo: false };
  const intro = renderIntro(meta);
  assert.match(intro, /Scalattice Bracket/);
  assert.match(intro, /\/help \[command\]/);
  assert.match(intro, /\/chat/);
  assert.match(intro, /Ctrl\+/);
  assert.equal(introRowCount(meta), intro.split('\n').length);
  assert.ok(introRowCount(meta) >= 6);
});

test('wide layout keeps chats in a full-height scrollable panel', async () => {
  const { renderBanner, renderChatPanel, chatSidebarView, layoutFrame } = await import('./tui.js');
  const chats = Array.from({ length: 40 }, (_, i) => ({ id: `c${i + 1}`, title: `Chat ${i + 1}` }));
  const wide = renderBanner({
    cwd: '/tmp/ws',
    model: 'qwen-3-coder-30b-a3b',
    columns: 120,
    currentId: 'c1',
    chats,
  });
  assert.doesNotMatch(wide, /\bChats\b/);
  const top = wide.split('\n')[0].replace(/\x1b\[[0-9;]*m/g, '');
  const lay = layoutFrame({ columns: 120, chats });
  assert.equal(lay.showSide, true);
  assert.equal(lay.cols, 120);
  assert.equal(lay.mainW, 86);
  assert.equal(top.length, 86);

  const plines = renderChatPanel(
    { chats, currentId: 'c1' },
    { height: 12, offset: 0, width: 34 }
  );
  assert.equal(plines.length, 12);
  const panelText = plines.join('\n');
  assert.match(panelText, /Explorer/);
  assert.match(panelText, /Chat 1/);
  assert.doesNotMatch(panelText, /Chat 40/);
  const named = renderChatPanel(
    { chats, currentId: 'c1', workspaceName: 'scalattice-cli' },
    { height: 12, offset: 0, width: 34 }
  ).join('\n');
  assert.match(named, /Explorer/);
  assert.match(named, /scalattice-cli/);
  const scrolled = chatSidebarView({ chats, currentId: 'c40' }, 12, 999);
  assert.ok(scrolled.shown.some((item) => item.title === 'Chat 40'));
  assert.ok(scrolled.offset > 0);
  assert.ok(scrolled.items.some((item) => item.kind === 'workspace'));

  const narrow = renderBanner({
    cwd: '/tmp/ws',
    model: 'qwen-3-coder-30b-a3b',
    columns: 80,
    currentId: 'c1',
    chats,
  });
  assert.doesNotMatch(narrow, /\bChats\b/);
  const ntop = narrow.split('\n')[0].replace(/\x1b\[[0-9;]*m/g, '');
  assert.equal(ntop.length, 80);
});

test('transcript wrap and history window keep older lines reachable', async () => {
  const { wrapLine, historyWindow } = await import('./tui.js');
  assert.deepEqual(wrapLine('abcdef', 3), ['abc', 'def']);
  const painted = wrapLine('\x1b[31mhello\x1b[0m', 3);
  assert.equal(painted.length, 2);
  assert.match(painted[0], /hel/);
  assert.match(painted[1], /lo/);
  const href = 'https://ex.com/cli';
  const linked = `\x1b]8;;${href}\x1b\\${href}\x1b]8;;\x1b\\`;
  const wrapped = wrapLine(linked, 10);
  assert.ok(wrapped.length >= 2);
  assert.equal(wrapped[0].includes('\x1b]8;;https://ex.com/cli\x1b\\'), true);
  assert.equal(wrapped[0].endsWith('\x1b]8;;\x1b\\'), true);
  assert.match(wrapped[1], /^\x1b\]8;;https:\/\/ex\.com\/cli\x1b\\/);
  assert.equal(wrapped.join('').replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, ''), href);
  const win = historyWindow(['a', 'b', 'c', 'd'], 2, 1);
  assert.deepEqual(win.slice, ['b', 'c']);
  assert.equal(win.offset, 1);
  assert.equal(win.maxOff, 2);
  const top = historyWindow(['a', 'b', 'c', 'd'], 2, 99);
  assert.deepEqual(top.slice, ['a', 'b']);
  assert.equal(top.offset, 2);
});

test('thinking is guttered italic, not plain assistant text', async () => {
  const { thinkDeltaToAnsi } = await import('./tui.js');
  const first = thinkDeltaToAnsi('plan the edit', {}, { width: 40 });
  assert.match(first.text, /┊ think/);
  assert.match(first.text, /┊ /);
  assert.match(first.text, /plan the edit/);
  assert.doesNotMatch(first.text, /\[ \]/);
  const next = thinkDeltaToAnsi('\nmore', first.state, { width: 40 });
  assert.match(next.text, /┊ /);
  assert.match(next.text, /more/);
});

test('left/right arrow helpers and input cursor line', async () => {
  const { isPlainArrowLeft, isPlainArrowRight, inputLineAtCursor } = await import('./tui.js');
  assert.equal(isPlainArrowLeft('\x1b[D'), true);
  assert.equal(isPlainArrowRight('\x1b[C'), true);
  assert.equal(isPlainArrowLeft('\x1b[C'), false);
  const at = inputLineAtCursor('hello\nworld', 8);
  assert.equal(at.line, 'world');
  assert.equal(at.col, 2);
});

test('splitMarkdownFolds extracts fenced code blocks', async () => {
  const { splitMarkdownFolds, historyWindow } = await import('./tui.js');
  const chunks = splitMarkdownFolds('intro\n```js\nconst x = 1\n```\noutro');
  assert.equal(chunks[0].kind, 'text');
  assert.equal(chunks[1].kind, 'fold');
  assert.equal(chunks[1].title, 'code · js');
  assert.deepEqual(chunks[1].lines, ['const x = 1']);
  const win = historyWindow(['a', 'b', 'c', 'd'], 2, 1);
  assert.equal(win.start, 1);
});

test('line submit accepts CR and CRLF; bare LF is Ctrl+J newline not submit', async () => {
  const {
    splitLineSubmit,
    commitSlashGhost,
    deleteWordBackward,
    deleteWhitespaceBackward,
    isMultilineBreakSeq,
    isDeleteWordSeq,
    ctrlArrowScrollDir,
    ctrlArrowWordDir,
    wordBoundaryLeft,
    wordBoundaryRight,
    isPlainArrowUp,
    isPlainArrowDown,
  } = await import('./tui.js');
  assert.deepEqual(splitLineSubmit('\r'), { line: '', rest: '' });
  assert.equal(splitLineSubmit('\n'), null);
  assert.deepEqual(splitLineSubmit('\r\n'), { line: '', rest: '' });
  assert.deepEqual(splitLineSubmit('/help\r\n'), { line: '/help', rest: '' });
  assert.equal(splitLineSubmit('/help\n'), null);
  assert.equal(splitLineSubmit('/help'), null);
  assert.deepEqual(splitLineSubmit('/help\r\nmore'), { line: '/help', rest: 'more' });
  assert.equal(commitSlashGhost('/se', 'curity '), '/security ');
  assert.equal(commitSlashGhost('/st', 'ream '), '/stream ');
  assert.equal(commitSlashGhost('/se', ''), '/se');
  assert.equal(commitSlashGhost('hello', 'world'), 'hello');
  assert.equal(deleteWordBackward('src/utils/foo.ts'), 'src/utils/foo.');
  assert.equal(deleteWordBackward('src/utils/foo.'), 'src/utils/foo');
  assert.equal(deleteWordBackward('hello world'), 'hello ');
  assert.equal(deleteWhitespaceBackward('hello world'), 'hello ');
  assert.equal(deleteWhitespaceBackward('echo src/utils/foo.ts'), 'echo ');
  assert.equal(deleteWhitespaceBackward('hello world '), 'hello ');
  assert.equal(isMultilineBreakSeq('\x1b[13;5~'), true);
  assert.equal(isMultilineBreakSeq('\x1b[13;2~'), true);
  assert.equal(isMultilineBreakSeq('\x1b[27;5;13~'), true);
  assert.equal(isMultilineBreakSeq('\x1b[27;2;13~'), true);
  assert.equal(isMultilineBreakSeq('\x1b[13;2u'), true);
  assert.equal(isMultilineBreakSeq('\x1b\r'), true);
  assert.equal(isDeleteWordSeq('\x1b\x7f'), true);
  assert.equal(isDeleteWordSeq('\x1b[127;5u'), true);
  assert.equal(isPlainArrowUp('\x1b[A'), true);
  assert.equal(isPlainArrowDown('\x1b[B'), true);
  assert.equal(ctrlArrowScrollDir('\x1b[A'), 0);
  assert.equal(ctrlArrowScrollDir('\x1b[1;5A'), 1);
  assert.equal(ctrlArrowScrollDir('\x1b[1;5B'), -1);
  assert.equal(ctrlArrowScrollDir('\x1b[5A'), 1);
  assert.equal(ctrlArrowScrollDir('\x1b[5B'), -1);
  assert.equal(ctrlArrowWordDir('\x1b[1;5D'), -1);
  assert.equal(ctrlArrowWordDir('\x1b[1;5C'), 1);
  assert.equal(ctrlArrowWordDir('\x1b[5D'), -1);
  assert.equal(ctrlArrowWordDir('\x1b[5C'), 1);
  assert.equal(ctrlArrowWordDir('\x1b[D'), 0);
  assert.equal(wordBoundaryLeft('hello world', 11), 6);
  assert.equal(wordBoundaryLeft('hello world', 6), 0);
  assert.equal(wordBoundaryRight('hello world', 0), 6);
  assert.equal(wordBoundaryRight('hello world', 6), 11);
  assert.equal(wordBoundaryRight('src/utils/foo.ts', 0), 3);
});

test('mouse highlight and wheel sequences never leak into typed text', async () => {
  const { takeInputEvents } = await import('./tui.js');
  const textOf = (buf) =>
    takeInputEvents(buf)
      .events.filter((e) => e.type === 'text')
      .map((e) => e.data)
      .join('');

  const wheel = takeInputEvents('\x1b[<64;80;24M');
  assert.equal(wheel.rest, '');
  assert.equal(wheel.events.length, 1);
  assert.equal(wheel.events[0].type, 'mouse');
  assert.equal(wheel.events[0].btn, 64);
  assert.equal(textOf('\x1b[<64;80;24M'), '');

  const drag = '\x1b[<0;10;5M\x1b[<32;11;5M\x1b[<32;12;6M\x1b[<0;12;6m';
  assert.equal(textOf(drag), '');
  assert.equal(takeInputEvents(drag).events.every((e) => e.type === 'mouse'), true);

  const split = takeInputEvents('\x1b[<64;80;24');
  assert.equal(split.events.length, 0);
  assert.equal(split.rest, '\x1b[<64;80;24');
  const done = takeInputEvents(`${split.rest}Mhello`);
  assert.equal(done.events[0].type, 'mouse');
  assert.equal(
    done.events
      .filter((e) => e.type === 'text')
      .map((e) => e.data)
      .join(''),
    'hello'
  );

  const x10cut = takeInputEvents('\x1b[M');
  assert.equal(x10cut.events.length, 0);
  const x10 = takeInputEvents(`\x1b[M${String.fromCharCode(32 + 64, 32 + 8, 32 + 3)}`);
  assert.equal(x10.events[0].type, 'mouse');
  assert.equal(x10.events[0].btn, 64);
  assert.equal(textOf(`\x1b[M${String.fromCharCode(32 + 0, 32 + 4, 32 + 4)}abc`), 'abc');

  const mixed = takeInputEvents('\x1b[<0;1;1M/help\x1b[<65;2;2m');
  assert.deepEqual(
    mixed.events.map((e) => e.type),
    ['mouse', 'text', 'mouse']
  );
  assert.equal(mixed.events[1].data, '/help');
});

test('elapsed time is compact ASCII', async () => {
  const { formatElapsed } = await import('./tui.js');
  assert.equal(formatElapsed(0), '0.0s');
  assert.equal(formatElapsed(1400), '1.4s');
  assert.equal(formatElapsed(61_000), '1m 01s');
});

test('help text has no em dashes', () => {
  const r = run(['bracket', '--help']);
  assert.doesNotMatch(r.stdout, /[\u2014\u2013]/);
});

test('backet is a typo alias for bracket --help', () => {
  const r = run(['backet', '--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /coding harness/);
});

test('Bracket, BRACKET, brackets, and BRACKETS are aliases', () => {
  for (const name of ['Bracket', 'BRACKET', 'brackets', 'BRACKETS', 'Brackets', 'bracket']) {
    const r = run([name, '--help']);
    assert.equal(r.status, 0, r.stderr || `${name} failed`);
    assert.match(r.stdout, /coding harness/, name);
  }
});

test('unknown commands still fail', () => {
  const r = run(['definitely-not-a-command']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr || r.stdout, /Unknown command/);
});

test('banner credit lines summarize wallet and matching grant', async () => {
  const { bannerCreditLines, formatCredits } = await import('../commands/misc.js');
  const billing = {
    unlimitedCredits: true,
    lifetimeSpendUsd: 1.5,
    modelCredits: [
      {
        modelId: 'qwen-3-8b',
        displayName: 'Qwen 3 8B',
        grantType: 'unlimited',
        expiresAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  };
  const lines = bannerCreditLines(billing, 'qwen-3-8b');
  assert.equal(lines[0], 'Wallet unlimited · spent $1.50');
  assert.equal(lines[1], 'Qwen 3 8B unlimited · expires 2026-12-01');
  const text = formatCredits(billing);
  assert.match(text, /Wallet: unlimited \(admin\)/);
  assert.match(text, /Lifetime spend: \$1\.50/);
  assert.match(text, /Qwen 3 8B \(unlimited\): unlimited/);

  const fractional = bannerCreditLines(
    {
      creditBalanceUsd: 0,
      lifetimeSpendUsd: 0.0154,
      modelCredits: [{ displayName: 'All models', grantType: 'balance', balanceUsd: 0.9997 }],
    },
    'qwen-3-coder-30b-a3b'
  );
  assert.equal(fractional[0], 'Wallet $0.00 · spent $0.0154');
  assert.equal(fractional[1], 'All models $0.9997');
  assert.doesNotMatch(fractional.join('\n'), /\$1\.00/);
  const fracText = formatCredits({
    creditBalanceUsd: 0,
    lifetimeSpendUsd: 0.0154,
    modelCredits: [{ displayName: 'All models', grantType: 'balance', balanceUsd: 0.9997 }],
  });
  assert.match(fracText, /Wallet: \$0\.00/);
  assert.match(fracText, /Lifetime spend: \$0\.0154/);
  assert.match(fracText, /All models \(balance\): \$0\.9997/);
});

test('whoami reports an env inference key even without a Cloud session', () => {
  const r = spawnSync(process.execPath, [bin, 'whoami'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      SCALATTICE_CONFIG_DIR: '/tmp/scalattice-cli-test-empty',
      SCALATTICE_NO_UPDATE: '1',
      SCALATTICE_SESSION_TOKEN: '',
      SCALATTICE_MGMT_KEY: '',
      SCALATTICE_API_KEY: 'slt_abcdefghijklmnopqrstuvwx',
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Inference: env \(…uvwx\)/);
  assert.match(r.stdout, /scalattice bracket/);
  assert.doesNotMatch(r.stdout, /Manage:/);
  assert.doesNotMatch(r.stdout, /slt_abcdefghijklmnopqrstuvwx/);
});

test('whoami reports bracket.key when env is empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-whoami-'));
  fs.writeFileSync(path.join(dir, 'bracket.key'), 'slt_filekeystoredherewxyz\n', { mode: 0o600 });
  const r = spawnSync(process.execPath, [bin, 'whoami'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      SCALATTICE_CONFIG_DIR: dir,
      SCALATTICE_NO_UPDATE: '1',
      SCALATTICE_SESSION_TOKEN: '',
      SCALATTICE_MGMT_KEY: '',
      SCALATTICE_API_KEY: '',
      OPENAI_API_KEY: '',
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Inference: bracket\.key \(…wxyz\)/);
  assert.doesNotMatch(r.stdout, /Manage:/);
  assert.doesNotMatch(r.stdout, /slt_filekeystoredherewxyz/);
});

test('bracket /whoami text omits Cloud session dump', async () => {
  const { bracketWhoamiText } = await import('../commands/misc.js');
  const text = bracketWhoamiText({
    version: '0.3.0',
    keySource: 'bracket.key',
    lastFour: '9Tyj',
    apiUrl: 'https://api.scalattice.cloud/v1',
  });
  assert.match(text, /CLI:  0\.3\.0/);
  assert.match(text, /Inference: bracket\.key \(…9Tyj\)/);
  assert.doesNotMatch(text, /Session:/);
  assert.doesNotMatch(text, /Email:/);
  assert.doesNotMatch(text, /Manage:/);
});

test('scalattice bracket api key shows the file and does not start the TUI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slt-bkey-cli-'));
  fs.writeFileSync(path.join(dir, 'bracket.key'), 'slt_abcdefghijklmnopqrstuvwx\n', { mode: 0o600 });
  const env = {
    ...process.env,
    SCALATTICE_CONFIG_DIR: dir,
    SCALATTICE_NO_UPDATE: '1',
    SCALATTICE_SESSION_TOKEN: '',
    SCALATTICE_MGMT_KEY: '',
    SCALATTICE_API_KEY: '',
    OPENAI_API_KEY: '',
  };
  const nested = spawnSync(process.execPath, [bin, 'bracket', 'api', 'key'], {
    encoding: 'utf8',
    env,
  });
  assert.equal(nested.status, 0, nested.stderr);
  assert.match(nested.stdout, /Source:  bracket\.key/);
  assert.match(nested.stdout, /…uvwx/);
  assert.doesNotMatch(nested.stdout, /slt_abcdefghijklmnopqrstuvwx/);
  assert.doesNotMatch(nested.stdout, /coding harness/);

  const shown = spawnSync(process.execPath, [bin, 'bracket', 'key'], { encoding: 'utf8', env });
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /Source:  bracket\.key/);

  const full = spawnSync(process.execPath, [bin, 'bracket', 'api', 'key', '--show'], {
    encoding: 'utf8',
    env,
  });
  assert.equal(full.status, 0, full.stderr);
  assert.match(full.stdout, /Full:    slt_abcdefghijklmnopqrstuvwx/);

  const alias = spawnSync(process.execPath, [bin, 'bracket', 'keys'], { encoding: 'utf8', env });
  assert.equal(alias.status, 0, alias.stderr);
  assert.match(alias.stdout, /Source:  bracket\.key/);

  const viaProvider = spawnSync(process.execPath, [bin, 'bracket', 'provider', 'key'], {
    encoding: 'utf8',
    env,
  });
  assert.equal(viaProvider.status, 0, viaProvider.stderr);
  assert.match(viaProvider.stdout, /Source:  bracket\.key/);

  const bad = spawnSync(process.execPath, [bin, 'bracket', 'api', 'key', 'nope'], {
    encoding: 'utf8',
    env,
  });
  assert.notEqual(bad.status, 0);
  assert.match(String(bad.stderr || bad.stdout), /Usage: scalattice bracket api key/);
});

