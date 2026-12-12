import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEdit } from './edit.js';
import { globToRegExp, resolveWorkspacePath } from './paths.js';
import { parseFallbackToolCalls } from './xmlTools.js';

test('applyEdit replaces a unique string', () => {
  assert.equal(applyEdit('foo bar foo', 'bar', 'baz'), 'foo baz foo');
});

test('applyEdit refuses a non-unique string', () => {
  assert.throws(() => applyEdit('foo foo', 'foo', 'bar'), /more than once/);
});

test('applyEdit replace_all', () => {
  assert.equal(applyEdit('foo foo', 'foo', 'bar', { replaceAll: true }), 'bar bar');
});

test('resolveWorkspacePath blocks escape', () => {
  assert.throws(() => resolveWorkspacePath('/tmp/ws', '../etc/passwd'), /escapes workspace/);
});

test('resolveWorkspacePath allows inside', () => {
  const r = resolveWorkspacePath('/tmp/ws', 'src/index.js');
  assert.equal(r.outside, false);
  assert.match(r.abs, /src\/index\.js$/);
});

test('glob **/*.js', () => {
  const re = globToRegExp('**/*.js');
  assert.ok(re.test('src/foo.js'));
  assert.ok(re.test('foo.js'));
  assert.ok(!re.test('src/foo.ts'));
});

test('read_file defaults to a slice not the whole file', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createToolRunner } = await import('./tools.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bracket-read-'));
  fs.writeFileSync(
    path.join(dir, 'big.txt'),
    Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n')
  );
  const run = createToolRunner({
    cwd: dir,
    permissions: { approve: async () => true },
    todos: [],
  });
  const out = await run({ function: { name: 'read_file', arguments: '{"path":"big.txt"}' } });
  assert.match(out, /400 lines/);
  assert.match(out, /line 160/);
  assert.doesNotMatch(out, /line 200/);
});

test('bash abort kills a long-running command', async () => {
  const os = await import('node:os');
  const { createToolRunner } = await import('./tools.js');
  const ac = new AbortController();
  const run = createToolRunner({
    cwd: os.tmpdir(),
    permissions: { approve: async () => true },
    todos: [],
    signal: ac.signal,
  });
  const started = Date.now();
  const pending = run({
    function: {
      name: 'bash',
      arguments: JSON.stringify({ command: 'sleep 30', timeout_ms: 300000 }),
    },
  });
  await new Promise((r) => setTimeout(r, 150));
  ac.abort();
  await assert.rejects(pending, (err) => err?.interrupted || /interrupted/i.test(err?.message || ''));
  assert.ok(Date.now() - started < 5000, 'abort should not wait for sleep 30');
});

test('parse Qwen-style tool XML', () => {
  const calls = parseFallbackToolCalls(`
<tool_call>
<function=bash>
<parameter=command>
ls -la
</parameter>
</function>
</tool_call>
`);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].function.name, 'bash');
  assert.equal(JSON.parse(calls[0].function.arguments).command, 'ls -la');
});

test('parse JSON tool_call block', () => {
  const calls = parseFallbackToolCalls(
    '<tool_call>{"name":"read_file","arguments":{"path":"README.md"}}</tool_call>'
  );
  assert.equal(calls[0].function.name, 'read_file');
  assert.equal(JSON.parse(calls[0].function.arguments).path, 'README.md');
});

test('parse tool_call JSON with nested braces in arguments', () => {
  const calls = parseFallbackToolCalls(
    '<tool_call>{"name":"write_file","arguments":{"path":"a.py","content":"def f():\\n    return {1: 2}\\n"}}</tool_call>'
  );
  assert.equal(calls[0].function.name, 'write_file');
  assert.equal(JSON.parse(calls[0].function.arguments).content.includes('return {1: 2}'), true);
});

test('parse Qwen arg_key tool XML', () => {
  const calls = parseFallbackToolCalls(`
<tool_call>
list_dir
<arg_key>path</arg_key>
<arg_value>.</arg_value>
</tool_call>
`);
  assert.equal(calls[0].function.name, 'list_dir');
  assert.equal(JSON.parse(calls[0].function.arguments).path, '.');
});

test('parse function/parameters JSON dumps without dropping later calls', () => {
  const calls = parseFallbackToolCalls(`
\`\`\`json
// Search for "error" in .js files
{
  "function": "grep",
  "parameters": {
    "pattern": "error",
    "glob": "*.js"
  }
}

// List directory contents
{
  "function": "list_dir",
  "parameters": {
    "path": "src"
  }
}

{
  "function": "todo_write",
  "parameters": {
    "items": [{ "id": "1", "content": "Fix login bug", "status": "in_progress" }]
  }
}
\`\`\`
`);
  assert.equal(calls.map((c) => c.function.name).join(','), 'grep,list_dir,todo_write');
  assert.equal(JSON.parse(calls[0].function.arguments).pattern, 'error');
  assert.equal(JSON.parse(calls[1].function.arguments).path, 'src');
  assert.equal(JSON.parse(calls[2].function.arguments).items[0].id, '1');
});

test('default settings stream and think with body.scalattice routing', async () => {
  const {
    defaultSettings,
    formatModelLabel,
    formatModeLabel,
    routingHeaders,
    routingScalattice,
    patchSettings,
    settingsLine,
  } = await import('./settings.js');
  const empty = {};
  const s = defaultSettings({}, empty);
  assert.equal(s.stream, true);
  assert.equal(s.thinking, true);
  assert.deepEqual(routingScalattice(s), {
    region: 'auto',
    vetReplicas: 1,
    security: 'tier1',
  });
  assert.deepEqual(routingHeaders(s), {});
  assert.equal(s.router, true);
  assert.equal(s.agentMode, 'agent');
  assert.match(settingsLine(s), /stream on · think on · region auto · vet 1 · security tier1/);
  assert.equal(s.modePinned, false);
  assert.doesNotMatch(settingsLine(s), /\bmodel:/);
  assert.doesNotMatch(settingsLine(s), /\bmode:/);
  assert.equal(formatModelLabel({ pinned: false, model: 'qwen-3-coder-30b-a3b' }), 'model: auto');
  assert.equal(formatModelLabel({ pinned: false, routed: 'qwen-3-8b' }), 'model: auto → qwen-3-8b');
  assert.equal(formatModelLabel({ pinned: true, model: 'qwen-3-32b' }), 'model: qwen-3-32b');
  assert.equal(formatModeLabel({ pinned: false }), 'mode: auto');
  const pinnedPlan = defaultSettings({ mode: 'plan' }, empty);
  assert.equal(pinnedPlan.modePinned, true);
  assert.equal(pinnedPlan.agentMode, 'plan');
  assert.equal(formatModeLabel({ pinned: true, mode: 'plan' }), 'mode: plan');
  assert.doesNotMatch(settingsLine(pinnedPlan), /mode plan/);

  const vet2 = defaultSettings({ vet: 2 }, empty);
  assert.equal(vet2.stream, false);
  assert.equal(vet2.vet, 2);
  assert.equal(routingScalattice(vet2).vetReplicas, 2);

  const streamWins = defaultSettings({ stream: true, vet: 2 }, empty);
  assert.equal(streamWins.stream, true);
  assert.equal(streamWins.vet, 1);

  const off = patchSettings(s, { stream: false, security: 'tier2.5' });
  assert.equal(off.stream, false);
  assert.equal(off.security, 'tier2.5');
});

test('slash help explains one command and settings are labeled', async () => {
  const { slashHelp, slashIndex, settingsBlock } = await import('./slash.js');
  const index = slashIndex();
  assert.match(index, /\/help \[command\]/);
  assert.match(index, /\/settings/);
  assert.match(index, /\/mode \[auto\|ask\|plan\|agent\]/);
  assert.doesNotMatch(index, /^\/plan /m);
  assert.doesNotMatch(index, /^\/ask /m);
  assert.doesNotMatch(index, /^\/agent /m);
  assert.match(slashHelp('ask'), /\/mode/);
  assert.match(index, /\/router/);
  assert.match(index, /\/mcp/);
  assert.match(slashHelp('mcp'), /mcp\.json/);
  assert.doesNotMatch(slashHelp('mcp'), /scalattice mcp/);
  assert.match(slashHelp('router', { router: true }), /Now: on/);
  assert.match(index, /^\/api /m);
  assert.doesNotMatch(index, /^\/key /m);
  assert.doesNotMatch(index, /^\/provider /m);
  assert.doesNotMatch(index, /^\/forget /m);
  assert.doesNotMatch(index, /^\/new /m);
  assert.doesNotMatch(index, /^\/clear /m);
  assert.match(index, /^\/delete /m);
  assert.match(index, /^\/chat /m);
  assert.doesNotMatch(index, /^\/chats /m);
  assert.match(index, /^\/workspace /m);
  assert.match(slashHelp('tools'), /Ask in the chat/);
  assert.doesNotMatch(index, /\/bash/);
  assert.doesNotMatch(index, /\/search/);

  const stream = slashHelp('stream', { stream: true, thinking: true, region: 'auto', vet: 1, security: 'tier1' });
  assert.match(stream, /\/stream \[on\|off\]/);
  assert.match(stream, /Now: on/);
  assert.match(stream, /vet 1/);
  assert.match(stream, /tier1/);

  const region = slashHelp('region', { region: 'eu' });
  assert.match(region, /Now: eu/);
  assert.match(region, /option\s+description/);
  assert.match(region, /^auto\s+any region/m);
  assert.match(region, /us\s+United States/);

  const chatHelp = slashHelp('chat');
  assert.match(chatHelp, /option\s+description/);
  assert.match(chatHelp, /\/chat rename \[n\|id\] TITLE\s+rename/);

  const unknown = slashHelp('nope');
  assert.match(unknown, /No help for \/nope/);
  assert.match(unknown, /\/help/);

  const block = settingsBlock({
    stream: true,
    thinking: true,
    region: 'auto',
    vet: 1,
    security: 'tier1',
  });
  assert.match(block, /Inference settings/);
  assert.match(block, /Stream\s+on/);
  assert.match(block, /Thinking\s+on/);
  assert.match(block, /Region\s+auto/);
  assert.match(block, /Vet\s+1/);
  assert.match(block, /Model\s+auto/);
  assert.match(block, /Mode\s+auto/);
  assert.doesNotMatch(block, /stream · think · auto/);
  assert.doesNotMatch(block, /[\u2014\u2013]/);
  assert.doesNotMatch(slashHelp('vet'), /[\u2014\u2013]/);
});

test('tab completes slash commands and arguments', async () => {
  const { completeSlash, slashHelp, canonSlash } = await import('./slash.js');
  const cmd = completeSlash('/se');
  assert.ok(cmd.matches.some((m) => m.startsWith('/settings')));
  assert.ok(cmd.matches.some((m) => m.startsWith('/security')));
  const stream = completeSlash('/st');
  assert.equal(stream.completed, '/stream ');
  const unique = completeSlash('/ex');
  assert.equal(unique.completed, '/exit ');
  const region = completeSlash('/region u');
  assert.ok(region.matches.some((m) => m.includes('us')));
  const onoff = completeSlash('/stream ');
  assert.deepEqual(
    onoff.matches.map((m) => m.trim()),
    ['/stream on', '/stream off']
  );
  const modes = completeSlash('/mode ');
  assert.deepEqual(
    modes.matches.map((m) => m.trim()).sort(),
    ['/mode agent', '/mode ask', '/mode auto', '/mode plan']
  );
  const router = completeSlash('/router ');
  assert.deepEqual(
    router.matches.map((m) => m.trim()),
    ['/router on', '/router off']
  );
  const models = completeSlash('/model q', { models: ['qwen-3-8b', 'qwen-3-32b'] });
  assert.ok(models.matches.some((m) => m.includes('qwen-3-8b')));
  const providerCmds = completeSlash('/provider ');
  assert.ok(providerCmds.matches.some((m) => m.includes('add')));
  const apiCmds = completeSlash('/api ');
  assert.ok(apiCmds.matches.some((m) => m.includes('key')));
  assert.ok(apiCmds.matches.some((m) => m.includes('add')));
  const key = completeSlash('/key ');
  assert.ok(key.matches.some((m) => m.includes('roll')));
  assert.ok(key.matches.some((m) => m.includes('revoke')));
  assert.ok(key.matches.some((m) => m.includes('set')));
  assert.ok(key.matches.some((m) => m.includes('new')));
  const apiKey = completeSlash('/api key ');
  assert.ok(apiKey.matches.some((m) => m.includes('set')));
  assert.ok(!apiKey.matches.some((m) => m.includes('add')));
  const apiUse = completeSlash('/api use ', { providers: ['scalattice', 'openai'] });
  assert.deepEqual(
    apiUse.matches.map((m) => m.trim()).sort(),
    ['/api use openai', '/api use scalattice']
  );
  assert.ok(!apiUse.matches.some((m) => /\blist\b/.test(m)));
  const apiUseDone = completeSlash('/api use scalattice ', { providers: ['scalattice'] });
  assert.deepEqual(apiUseDone.matches, []);
  const streamDone = completeSlash('/stream on ');
  assert.deepEqual(streamDone.matches, []);
  const apiAdd = completeSlash('/api add ');
  assert.deepEqual(apiAdd.matches, []);
  assert.match(apiAdd.hint, /NAME/);
  assert.match(apiAdd.hint, /URL/);
  const apiAddUrl = completeSlash('/api add openai ');
  assert.match(apiAddUrl.hint, /URL/);
  const apiKeySet = completeSlash('/api key set ');
  assert.match(apiKeySet.hint, /SECRET/);
  const rename = completeSlash('/rename ');
  assert.match(rename.hint, /title/i);
  const keyHelp = slashHelp('key');
  assert.match(keyHelp, /\/api key set/);
  assert.match(keyHelp, /bracket.key/);
  const providerHelp = slashHelp('provider');
  assert.match(providerHelp, /cannot be removed/i);
  assert.match(providerHelp, /\/api key/);
  const chats = completeSlash('/chats ');
  assert.ok(chats.matches.some((m) => m.includes('list') || m.includes('new')));
  assert.equal(canonSlash('chats'), 'chat');
  const chat = completeSlash('/chat ', { workspaces: ['docs'], chats: [{ id: 'c1' }] });
  assert.ok(chat.matches.some((m) => m.includes('list')));
  assert.ok(chat.matches.some((m) => m.includes('rename')));
  assert.ok(chat.matches.some((m) => m.includes('move')));
  assert.ok(chat.matches.some((m) => m.includes('rm')));
  const chatMove = completeSlash('/chat move ', { workspaces: ['docs'], chats: [{ id: 'c1' }] });
  assert.ok(chatMove.matches.some((m) => m.includes('global') || m.includes('docs')));
  assert.match(slashHelp('chat'), /\/chat rename/);
  assert.match(slashHelp('chat'), /\/chat move/);
  assert.match(slashHelp('chats'), /\/chat list/);
  assert.equal(completeSlash('/move ').matches.some((m) => m.includes('/move ')), false);
});

test('thinking tag is applied to the last user turn only', async () => {
  const { applyThinkingTag } = await import('./think.js');
  const msgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'one' },
    { role: 'assistant', content: 'ok' },
    { role: 'user', content: 'two /no_think' },
  ];
  const on = applyThinkingTag(msgs, true);
  assert.equal(on[1].content, 'one');
  assert.equal(on[3].content, 'two\n/think');
  assert.equal(msgs[3].content, 'two /no_think');
  const off = applyThinkingTag(msgs, false);
  assert.equal(off[3].content, 'two\n/no_think');
  const afterTool = applyThinkingTag(
    [
      { role: 'user', content: 'search it' },
      { role: 'assistant', tool_calls: [{ id: 'c1', function: { name: 'web_search' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'hits' },
    ],
    true
  );
  assert.equal(afterTool[0].content, 'search it\n/no_think');
});

test('think splitter holds partial tags and splits reasoning', async () => {
  const { createThinkSplitter } = await import('./think.js');
  const s = createThinkSplitter();
  const a = s.push('<thi');
  assert.deepEqual(a, []);
  const b = s.push('nk>plan</th');
  assert.deepEqual(b, [{ type: 'thinking', text: 'plan' }]);
  const c = s.push('ink>answer');
  assert.deepEqual(c, [{ type: 'content', text: 'answer' }]);
  assert.deepEqual(s.pushThinking(' extra'), [{ type: 'thinking', text: ' extra' }]);
});

test('listModels keeps catalog context windows', async () => {
  const { listModelIds, listModels } = await import('./client.js');
  const orig = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 'qwen-3-coder-30b-a3b', max_context_tokens: 32768 },
          { id: 'skip-me' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  try {
    assert.deepEqual(await listModels({ apiUrl: 'https://api.example', apiKey: 'k' }), [
      { id: 'qwen-3-coder-30b-a3b', maxContextTokens: 32768, jobKind: 'chat', vision: false },
      { id: 'skip-me', maxContextTokens: 0, jobKind: 'chat', vision: false },
    ]);
    assert.deepEqual(await listModelIds({ apiUrl: 'https://api.example', apiKey: 'k' }), [
      'qwen-3-coder-30b-a3b',
      'skip-me',
    ]);
  } finally {
    globalThis.fetch = orig;
  }
});

test('inferenceUrl does not double /v1', async () => {
  const { inferenceUrl } = await import('./client.js');
  assert.equal(
    inferenceUrl('https://api.scalattice.cloud/v1', '/v1/chat/completions'),
    'https://api.scalattice.cloud/v1/chat/completions'
  );
  assert.equal(
    inferenceUrl('https://api.scalattice.cloud/v1', '/chat/completions'),
    'https://api.scalattice.cloud/v1/chat/completions'
  );
  assert.equal(
    inferenceUrl('https://api.scalattice.cloud', 'models'),
    'https://api.scalattice.cloud/v1/models'
  );
});

test('chatCompletion ignores SSE comment keepalives', async () => {
  const { chatCompletion } = await import('./client.js');
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    const sse = [
      ': scalattice-waiting',
      '',
      ': scalattice-keepalive',
      '',
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const parts = [];
    const msg = await chatCompletion({
      apiUrl: 'https://api.example',
      apiKey: 'slt_x',
      model: 'qwen',
      messages: [{ role: 'user', content: 'hello' }],
      onDelta: (p) => parts.push(p),
    });
    assert.equal(msg.content, 'hi');
    assert.deepEqual(
      parts.map((p) => p.type),
      ['content']
    );
  } finally {
    globalThis.fetch = orig;
  }
});

test('chatCompletion streams by default and sends body.scalattice', async () => {
  const { chatCompletion } = await import('./client.js');
  const orig = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, opts) => {
    captured = { url, opts };
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'plan' } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const parts = [];
    const msg = await chatCompletion({
      apiUrl: 'https://api.example',
      apiKey: 'slt_x',
      model: 'qwen',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [{ type: 'function', function: { name: 'grep' } }],
      onDelta: (p) => parts.push(p),
    });
    const body = JSON.parse(captured.opts.body);
    assert.equal(captured.url, 'https://api.example/v1/chat/completions');
    assert.equal(body.stream, true);
    assert.equal(body.tools.length, 1);
    assert.equal(body.tools[0].function.name, 'grep');
    assert.equal(body.tool_choice, 'auto');
    assert.match(body.messages.at(-1).content, /\/think$/);
    assert.deepEqual(body.scalattice, { region: 'auto', vetReplicas: 1, security: 'tier1' });
    assert.equal(captured.opts.headers['X-Scalattice-Vet-Replicas'], undefined);
    assert.equal(captured.opts.headers['X-Scalattice-Security'], undefined);
    assert.equal(captured.opts.headers['X-Scalattice-Region'], undefined);
    assert.equal(msg.content, 'hi');
    assert.equal(msg.reasoning_content, 'plan');
    assert.deepEqual(
      parts.map((p) => p.type),
      ['thinking', 'content']
    );
  } finally {
    globalThis.fetch = orig;
  }
});

test('imageGenerations and audioSpeech send body.scalattice', async () => {
  const { audioSpeech, imageGenerations } = await import('./client.js');
  const orig = globalThis.fetch;
  const captured = [];
  globalThis.fetch = async (url, opts) => {
    captured.push({ url, opts });
    if (String(url).includes('/audio/speech')) {
      return new Response(Buffer.from('ID3'), {
        status: 200,
        headers: {
          'content-type': 'audio/mpeg',
          'X-Scalattice-Characters': '21',
          'X-Scalattice-Audio-Seconds': '1.2',
        },
      });
    }
    return new Response(JSON.stringify({ created: 1, data: [{ b64_json: 'abc' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const img = await imageGenerations({
      apiUrl: 'https://api.example',
      apiKey: 'slt_x',
      model: 'sdxl-turbo',
      prompt: 'fog',
      settings: { region: 'eu', vet: 1, security: 'tier1', stream: false },
    });
    assert.equal(img.data[0].b64_json, 'abc');
    const speech = await audioSpeech({
      apiUrl: 'https://api.example',
      apiKey: 'slt_x',
      model: 'qwen3-tts',
      input: 'Hello from Scalattice.',
      settings: { region: 'auto', stream: false },
    });
    assert.equal(speech.buffer.toString('utf8'), 'ID3');
    assert.equal(speech.characters, 21);
    assert.equal(captured[0].url, 'https://api.example/v1/images/generations');
    assert.equal(captured[1].url, 'https://api.example/v1/audio/speech');
    const imageBody = JSON.parse(captured[0].opts.body);
    const speechBody = JSON.parse(captured[1].opts.body);
    assert.deepEqual(imageBody.scalattice, { region: 'eu', vetReplicas: 1, security: 'tier1' });
    assert.deepEqual(speechBody.scalattice, { region: 'auto', vetReplicas: 1, security: 'tier1' });
    assert.equal(captured[0].opts.headers['X-Scalattice-Region'], undefined);
  } finally {
    globalThis.fetch = orig;
  }
});

test('stream does not dump a trailing full message after deltas', async () => {
  const { chatCompletion } = await import('./client.js');
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hi' } }] })}`,
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {},
            finish_reason: 'stop',
            message: { role: 'assistant', content: 'hi', reasoning_content: 'plan' },
          },
        ],
      })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const parts = [];
    const msg = await chatCompletion({
      apiUrl: 'https://api.example',
      apiKey: 'slt_x',
      model: 'qwen',
      messages: [{ role: 'user', content: 'hello' }],
      onDelta: (p) => parts.push(p.text),
    });
    assert.equal(msg.content, 'hi');
    assert.equal(parts.join(''), 'hi');
  } finally {
    globalThis.fetch = orig;
  }
});

test('stream keeps tool_calls from the final message and incremental args', async () => {
  const { chatCompletion } = await import('./client.js');
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    const sse = [
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'grep', arguments: '' } }] } }],
      })}`,
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"pattern":' } }] } }],
      })}`,
      `data: ${JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] } }],
      })}`,
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {},
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: 'c1',
                  type: 'function',
                  function: { name: 'grep', arguments: '{"pattern":"x"}' },
                },
              ],
            },
          },
        ],
      })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const msg = await chatCompletion({
      apiUrl: 'https://api.example',
      apiKey: 'slt_x',
      model: 'qwen',
      messages: [{ role: 'user', content: 'find x' }],
    });
    assert.equal(msg.tool_calls.length, 1);
    assert.equal(msg.tool_calls[0].function.name, 'grep');
    assert.equal(msg.tool_calls[0].function.arguments, '{"pattern":"x"}');
  } finally {
    globalThis.fetch = orig;
  }
});

test('runLoop sends tools, runs streamed tool_calls, then posts tool results', async () => {
  const { runLoop } = await import('./loop.js');
  const orig = globalThis.fetch;
  const bodies = [];
  let n = 0;
  globalThis.fetch = async (_url, opts) => {
    bodies.push(JSON.parse(opts.body));
    n += 1;
    if (n === 1) {
      const sse = [
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_grep',
                    type: 'function',
                    function: { name: 'grep', arguments: '{"pattern":"x"}' },
                  },
                ],
              },
            },
          ],
        })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'found it' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const ran = [];
    const out = await runLoop({
      apiUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-4.1',
      messages: [{ role: 'user', content: 'find x' }],
      tools: [{ type: 'function', function: { name: 'grep' } }],
      runTool: async (call) => {
        ran.push(call.function.name);
        return 'path:1:x';
      },
    });
    assert.equal(bodies[0].tools[0].function.name, 'grep');
    assert.equal(bodies[0].stream, true);
    assert.equal(ran[0], 'grep');
    assert.equal(bodies[1].messages.at(-1).role, 'tool');
    assert.equal(bodies[1].messages.at(-1).tool_call_id, 'call_grep');
    assert.equal(bodies[1].messages.at(-2).tool_calls[0].function.name, 'grep');
    assert.equal(out.reason, 'stop');
    assert.match(out.messages.at(-1).content, /found it/);
  } finally {
    globalThis.fetch = orig;
  }
});

test('runLoop requires a tool call after tools; finish ends the turn', async () => {
  const { runLoop, TOOL_PROTOCOL_NUDGE } = await import('./loop.js');
  const orig = globalThis.fetch;
  const bodies = [];
  let n = 0;
  globalThis.fetch = async (_url, opts) => {
    bodies.push(JSON.parse(opts.body));
    n += 1;
    if (n === 1) {
      const sse = [
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_ls',
                    type: 'function',
                    function: { name: 'list_dir', arguments: '{"path":"."}' },
                  },
                ],
              },
            },
          ],
        })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (n === 2) {
      // Text-only after tools — protocol violation even if tool_choice was required.
      const sse = [
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "I'll now make the fix to the controller:" } }],
        })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    const sse = [
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_finish',
                  type: 'function',
                  function: {
                    name: 'finish',
                    arguments: JSON.stringify({ message: 'Wrote /srv/python_script_test.py' }),
                  },
                },
              ],
            },
          },
        ],
      })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const notes = [];
    const out = await runLoop({
      apiUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'qwen',
      messages: [{ role: 'user', content: 'write a script' }],
      tools: [
        { type: 'function', function: { name: 'list_dir' } },
        { type: 'function', function: { name: 'finish' } },
      ],
      runTool: async () => 'index.js\npackage.json',
      onRetry: (msg) => notes.push(msg),
    });
    assert.equal(n, 3);
    assert.equal(bodies[0].tool_choice, 'auto');
    assert.equal(bodies[1].tool_choice, 'required');
    assert.equal(bodies[2].tool_choice, 'required');
    assert.match(String(bodies[2].messages.at(-1).content), new RegExp(TOOL_PROTOCOL_NUDGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(out.reason, 'stop');
    assert.ok(
      out.messages.some(
        (m) =>
          m.role === 'assistant' &&
          m.tool_calls?.some((tc) => tc.function?.name === 'finish') &&
          /Wrote/.test(m.content || '')
      )
    );
    assert.ok(notes.some((m) => /no tool call/i.test(m)));
  } finally {
    globalThis.fetch = orig;
  }
});

test('runLoop protocol-nudges twice when the model keeps returning text after tools', async () => {
  const { runLoop } = await import('./loop.js');
  const orig = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => {
    n += 1;
    if (n === 1) {
      const sse = [
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_ls',
                    type: 'function',
                    function: { name: 'list_dir', arguments: '{"path":"."}' },
                  },
                ],
              },
            },
          ],
        })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (n === 2 || n === 3) {
      const sse = [
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "I'll create a small Node.js script:" } }],
        })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    const sse = [
      `data: ${JSON.stringify({
        choices: [{ delta: { content: 'Done — checked unreplied mail.' } }],
      })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const out = await runLoop({
      apiUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'qwen',
      messages: [{ role: 'user', content: 'check mail' }],
      tools: [
        { type: 'function', function: { name: 'list_dir' } },
        { type: 'function', function: { name: 'finish' } },
      ],
      runTool: async () => 'ok',
    });
    assert.equal(n, 4);
    assert.equal(out.reason, 'stop');
    assert.match(out.messages.at(-1).content, /Done/);
  } finally {
    globalThis.fetch = orig;
  }
});

test('runLoop stops the turn when a tool is interrupted', async () => {
  const { runLoop } = await import('./loop.js');
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    const sse = [
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_bash',
                  type: 'function',
                  function: { name: 'bash', arguments: '{"command":"sleep 30"}' },
                },
              ],
            },
          },
        ],
      })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    await assert.rejects(
      runLoop({
        apiUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test',
        model: 'gpt-4.1',
        messages: [{ role: 'user', content: 'run' }],
        tools: [{ type: 'function', function: { name: 'bash' } }],
        runTool: async () => {
          throw Object.assign(new Error('Interrupted'), { interrupted: true });
        },
      }),
      (err) => err?.interrupted
    );
  } finally {
    globalThis.fetch = orig;
  }
});

test('runLoop retries without thinking when a think-only turn is empty', async () => {
  const { runLoop } = await import('./loop.js');
  const orig = globalThis.fetch;
  const bodies = [];
  let n = 0;
  globalThis.fetch = async (_url, opts) => {
    bodies.push(JSON.parse(opts.body));
    n += 1;
    if (n === 1) {
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'planning ' } }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}`,
        'data: [DONE]',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'hello' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const notes = [];
    const out = await runLoop({
      apiUrl: 'https://api.example/v1',
      apiKey: 'k',
      model: 'qwen',
      messages: [{ role: 'user', content: 'hi' }],
      onRetry: (m) => notes.push(m),
    });
    assert.equal(bodies.length, 2);
    assert.match(bodies[0].messages.at(-1).content, /\/think$/);
    assert.match(bodies[1].messages.at(-1).content, /\/no_think$/);
    assert.equal(notes.length, 1);
    assert.equal(out.reason, 'stop');
    assert.equal(out.messages.at(-1).content, 'hello');
  } finally {
    globalThis.fetch = orig;
  }
});

test('fitMessagesForContext drops early turns before the GPU window fills', async () => {
  const { estimateTokens, fitMessagesForContext, isContextOverflowError } = await import('./prompt.js');
  const tools = [{ type: 'function', function: { name: 'grep', description: 'search' } }];
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'a'.repeat(4000) },
    { role: 'assistant', content: 'b'.repeat(4000) },
    { role: 'user', content: 'c'.repeat(4000) },
    { role: 'assistant', content: 'd'.repeat(4000) },
    { role: 'user', content: 'latest' },
  ];
  const fitted = fitMessagesForContext(messages, { budget: 800, tools, keep: 4 });
  assert.ok(estimateTokens(fitted, tools) < estimateTokens(messages, tools));
  assert.equal(fitted[0].role, 'system');
  assert.match(fitted.at(-1).content, /latest/);
  assert.match(fitted.map((m) => m.content).join('\n'), /compacted/);
  assert.equal(
    isContextOverflowError(
      new Error('API 400: This model\'s maximum context length is 4096 tokens. Shorten the messages or reduce max_tokens.')
    ),
    true
  );
});

test('fitMessagesForContext leaves a mid-size chat alone on a 32k catalog window', async () => {
  const { catalogContextTokens, contextPromptBudget, fitMessagesForContext } = await import('./prompt.js');
  assert.equal(
    catalogContextTokens([{ id: 'qwen-3-coder-30b-a3b', maxContextTokens: 32768 }], 'qwen-3-coder-30b-a3b'),
    32768
  );
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'tell me about your favourite science novel' },
    { role: 'assistant', content: 'x'.repeat(6000) },
    { role: 'user', content: 'find me the live pricing data for scalattice.com' },
  ];
  const budget = contextPromptBudget(32768);
  const fitted = fitMessagesForContext(messages, { budget, keep: 8 });
  assert.equal(fitted, messages);
});

test('runLoop does not pre-shrink a mid-size chat against a 32k catalog window', async () => {
  const { runLoop } = await import('./loop.js');
  const orig = globalThis.fetch;
  let captured;
  globalThis.fetch = async (_url, opts) => {
    captured = JSON.parse(opts.body);
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const notes = [];
    const essay = `old essay ${'x'.repeat(6000)}`;
    await runLoop({
      apiUrl: 'https://api.example/v1',
      apiKey: 'k',
      model: 'qwen-3-coder-30b-a3b',
      settings: { maxContextTokens: 32768, thinking: false },
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: essay },
        { role: 'assistant', content: 'y'.repeat(4000) },
        { role: 'user', content: 'find me the live pricing data for scalattice.com' },
      ],
      onRetry: (m) => notes.push(m),
    });
    assert.equal(notes.length, 0);
    assert.equal(captured.messages[1].content, essay);
    assert.match(captured.messages.at(-1).content, /live pricing data/);
  } finally {
    globalThis.fetch = orig;
  }
});

test('runLoop compacts and retries when the API rejects an oversize prompt', async () => {
  const { runLoop } = await import('./loop.js');
  const orig = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async (_url, opts) => {
    n += 1;
    const body = JSON.parse(opts.body);
    if (n === 1) {
      return new Response(
        JSON.stringify({
          error: {
            message:
              "This model's maximum context length is 4096 tokens. However, you requested 5559 tokens (4264 in the messages, 1295 in the completion). Shorten the messages or reduce max_tokens.",
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    }
    assert.ok(body.messages.some((m) => String(m.content || '').includes('latest')));
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const notes = [];
    const out = await runLoop({
      apiUrl: 'https://api.example/v1',
      apiKey: 'k',
      model: 'qwen',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: `old essay ${'x'.repeat(9000)}` },
        { role: 'assistant', content: 'y'.repeat(9000) },
        { role: 'user', content: 'latest' },
      ],
      onRetry: (m) => notes.push(m),
    });
    assert.equal(n, 2);
    assert.ok(notes.some((m) => /compact|shrink/i.test(m)));
    assert.equal(out.messages.at(-1).content, 'ok');
  } finally {
    globalThis.fetch = orig;
  }
});

test('local logo SVG rasterizes to a cell mark', async () => {
  const { logoMark, LOGO_URL, LOGO_COLS, LOGO_ROWS, loadLogoSvg, detectImageProtocol } = await import('./logo.js');
  assert.match(LOGO_URL, /scalattice\.com\/resources\/logos\/scalattice\/logo-light-noword\.svg/);
  assert.match(loadLogoSvg(), /<path /);
  assert.match(loadLogoSvg(), /M82 430\.001H190\.75/);
  assert.doesNotMatch(loadLogoSvg(), /407\.403 282\.854/);
  const prev = process.env.SCALATTICE_BRACKET_LOGO;
  process.env.SCALATTICE_BRACKET_LOGO = 'cells';
  try {
    const mark = logoMark({ cols: LOGO_COLS, rows: LOGO_ROWS, color: false });
    assert.equal(mark.width, LOGO_COLS);
    assert.equal(mark.lines.length, LOGO_ROWS);
    assert.equal(mark.protocol, 'cells');
    assert.match(mark.lines.join('\n'), /[\u2800-\u28FF]/);
    assert.equal(detectImageProtocol(), 'cells');
    assert.match(mark.lines.join('\n'), / {2,}/);
  } finally {
    if (prev === undefined) delete process.env.SCALATTICE_BRACKET_LOGO;
    else process.env.SCALATTICE_BRACKET_LOGO = prev;
  }
});

test('logo pulses between white and sunny orange', async () => {
  const {
    logoMark,
    logoPulseFg,
    logoPulseFgFromPhase,
    LOGO_COLS,
    LOGO_ROWS,
    LOGO_PULSE_MS,
    LOGO_PULSE_BUSY_MS,
  } = await import('./logo.js');
  assert.ok(LOGO_PULSE_BUSY_MS < LOGO_PULSE_MS);
  assert.deepEqual(logoPulseFg(0), { r: 245, g: 245, b: 245 });
  assert.deepEqual(logoPulseFg(LOGO_PULSE_MS / 2), { r: 247, g: 75, b: 1 });
  assert.deepEqual(logoPulseFgFromPhase(0.5), { r: 247, g: 75, b: 1 });
  assert.deepEqual(logoPulseFg(LOGO_PULSE_BUSY_MS / 2, LOGO_PULSE_BUSY_MS), { r: 247, g: 75, b: 1 });
  const prev = process.env.SCALATTICE_BRACKET_LOGO;
  process.env.SCALATTICE_BRACKET_LOGO = 'cells';
  try {
    const w = logoMark({ cols: LOGO_COLS, rows: LOGO_ROWS, color: true, now: 0 });
    const o = logoMark({ cols: LOGO_COLS, rows: LOGO_ROWS, color: true, now: LOGO_PULSE_MS / 2 });
    assert.match(w.lines.join('\n'), /38;2;245;245;245/);
    assert.match(o.lines.join('\n'), /38;2;247;75;1/);
  } finally {
    if (prev === undefined) delete process.env.SCALATTICE_BRACKET_LOGO;
    else process.env.SCALATTICE_BRACKET_LOGO = prev;
  }
});

test('logoMark emits Kitty graphics when forced', async () => {
  const { logoMark, LOGO_COLS, LOGO_ROWS } = await import('./logo.js');
  const prev = process.env.SCALATTICE_BRACKET_LOGO;
  process.env.SCALATTICE_BRACKET_LOGO = 'kitty';
  try {
    const mark = logoMark({ cols: LOGO_COLS, rows: LOGO_ROWS, color: true });
    assert.equal(mark.protocol, 'kitty');
    assert.equal(mark.width, LOGO_COLS);
    assert.match(mark.lines[0], /\x1b_G.*C=1/);
    assert.match(mark.lines[0], new RegExp(` {${LOGO_COLS}}$`));
    assert.equal(mark.lines[1], ' '.repeat(LOGO_COLS));
    assert.equal(mark.lines.length, LOGO_ROWS);
  } finally {
    if (prev === undefined) delete process.env.SCALATTICE_BRACKET_LOGO;
    else process.env.SCALATTICE_BRACKET_LOGO = prev;
  }
});

test('renderImage decodes PNG and JPEG bytes', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { decodeImage, renderImage } = await import('./image.js');
  const media = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'media');
  const png = decodeImage(fs.readFileSync(path.join(media, 'logo-mark.png')));
  assert.equal(png.format, 'png');
  assert.ok(png.width >= 128);
  assert.equal(png.rgba.length, png.width * png.height * 4);
  const cells = renderImage(png, { cols: 8, rows: 4, protocol: 'cells', style: 'braille', color: false });
  assert.equal(cells.protocol, 'cells');
  assert.equal(cells.lines.length, 4);
  assert.match(cells.lines.join('\n'), /[\u2800-\u28FF]/);

  // Tiny baseline greyscale JPEG (8×8) — exercise jpg decode + kitty passthrough.
  const u16 = (n) => Buffer.from([(n >> 8) & 255, n & 255]);
  const dcL = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
  const dcV = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const dhtDc = Buffer.alloc(1 + 16 + dcV.length);
  dhtDc[0] = 0x00;
  for (let i = 0; i < 16; i += 1) dhtDc[1 + i] = dcL[i];
  dcV.forEach((v, i) => {
    dhtDc[17 + i] = v;
  });
  const acL = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
  const acV = [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32,
    0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16,
    0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
    0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
    0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94,
    0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
    0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8,
    0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
    0xf9, 0xfa,
  ];
  const dhtAc = Buffer.alloc(1 + 16 + acV.length);
  dhtAc[0] = 0x10;
  for (let i = 0; i < 16; i += 1) dhtAc[1 + i] = acL[i];
  acV.forEach((v, i) => {
    dhtAc[17 + i] = v;
  });
  const dqt = Buffer.alloc(65);
  for (let i = 1; i < 65; i += 1) dqt[i] = 16;
  const jpg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xdb]),
    u16(67),
    dqt,
    Buffer.from([0xff, 0xc0]),
    u16(11),
    Buffer.from([8, 0, 8, 0, 8, 1, 1, 0x11, 0]),
    Buffer.from([0xff, 0xc4]),
    u16(dhtDc.length + 2),
    dhtDc,
    Buffer.from([0xff, 0xc4]),
    u16(dhtAc.length + 2),
    dhtAc,
    Buffer.from([0xff, 0xda]),
    u16(8),
    Buffer.from([1, 1, 0x00, 0, 0x3f, 0, 0x28, 0xff, 0xd9]),
  ]);
  const decoded = decodeImage(jpg);
  assert.equal(decoded.format, 'jpg');
  assert.equal(decoded.width, 8);
  assert.equal(decoded.height, 8);
  const kitty = renderImage(decoded, { cols: 4, rows: 2, protocol: 'kitty' });
  assert.equal(kitty.protocol, 'kitty');
  assert.match(kitty.lines[0], /\x1b_G.*f=25/);
});
