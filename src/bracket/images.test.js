import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildUserContent,
  chipFor,
  collectImagePaths,
  nextChipIndex,
  peelImagePathsFromPaste,
  writeAttachmentFile,
} from './images.js';
import { isImagePasteChord } from './clipboard.js';
import { parseVoiceArg, createHoldDetector } from './voice.js';

test('clipboard paste chords match Ctrl+V and Alt+V', () => {
  assert.equal(isImagePasteChord('\x16'), true);
  assert.equal(isImagePasteChord('\x1bv'), true);
  assert.equal(isImagePasteChord('v'), false);
});

test('peelImagePathsFromPaste turns dropped paths into attachments', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bracket-img-'));
  const file = path.join(dir, 'shot.png');
  // Minimal PNG
  fs.writeFileSync(
    file,
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
  const peeled = peelImagePathsFromPaste(`look at '${file}' please`, dir);
  assert.equal(peeled.paths.length, 1);
  assert.equal(peeled.paths[0].abs, file);
  assert.match(peeled.text, /look at/i);
  assert.doesNotMatch(peeled.text, /\.png/);
});

test('buildUserContent embeds clipboard bytes as image_url parts', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const saved = writeAttachmentFile({ bytes: png, mime: 'image/png' });
  const content = buildUserContent('what is this [Image #1]', {
    cwd: os.tmpdir(),
    attachments: [{ abs: saved.abs, mime: 'image/png', bytes: png }],
  });
  assert.ok(Array.isArray(content));
  assert.equal(content[0].type, 'text');
  assert.equal(content[1].type, 'image_url');
  assert.match(content[1].image_url.url, /^data:image\/png;base64,/);
});

test('chip helpers', () => {
  assert.equal(chipFor(2), '[Image #2]');
  assert.equal(nextChipIndex('hi [Image #1]', []), 2);
  assert.equal(nextChipIndex('', [{ id: 3 }]), 4);
});

test('collectImagePaths finds workspace-relative images', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bracket-img2-'));
  const file = path.join(dir, 'a.jpg');
  fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const hits = collectImagePaths('see a.jpg', dir);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rel, 'a.jpg');
});

test('parseVoiceArg toggles hold/tap/off', () => {
  assert.equal(parseVoiceArg('', { enabled: false, mode: 'hold' }).enabled, true);
  assert.equal(parseVoiceArg('off', { enabled: true, mode: 'hold' }).enabled, false);
  assert.equal(parseVoiceArg('tap', { enabled: false, mode: 'hold' }).mode, 'tap');
  assert.equal(parseVoiceArg('hold', { enabled: false, mode: 'tap' }).mode, 'hold');
});

test('hold detector starts after key-repeat warmup', () => {
  const events = [];
  const hold = createHoldDetector({
    warmupCount: 3,
    repeatMs: 20,
    onWarmup: () => events.push('warmup'),
    onStart: () => events.push('start'),
    onEnd: () => events.push('end'),
  });
  assert.equal(hold.onSpace(), 'warmup');
  assert.equal(hold.onSpace(), 'eat');
  assert.equal(hold.onSpace(), 'start');
  assert.deepEqual(events, ['warmup', 'start']);
  hold.reset();
});
