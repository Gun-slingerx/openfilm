import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { speechCandidate, recognizeSpeechIntent, resolveSpeechTargets } from './speech-route.mjs';
import { speechBudget } from './speech-budget.mjs';
import { proofread } from './speech-proofread.mjs';
import { batchSummary, flashClient, runBatch, selectCuts, speechInput } from './speech-batch.mjs';
const model = '["deepseek-official","deepseek-flash"]';
const meta = {
  agent: 'deepseek',
  projectTitle: '项目 / 客户 / 时间线 07',
  turn: { localAgent: { model: 'DeepSeek · High' } },
};
const request = 'skill “local-zhugo-nongji-koubo” 剪辑包装时间线07';
const route = (prompt = request, options = {}) => speechCandidate({ ...meta, prompt, ...options }, model);
const list = {
  initial: 'b',
  timelines: [
    { id: 'a', name: '时间线 06' },
    { id: 'b', name: '时间线 07' },
  ],
};
const speech = { skills: ['zhugo-nongji-koubo'], request: '剪辑时间线06和07' };
const make = async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'speech-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
};
test('single, explicit ranges, fixed and recoveries use the same profile, permissions and live model choice', () => {
  assert.equal(route(request, { agent: 'codex', editMode: 'fast' }), undefined);
  assert.deepEqual(route(request, { editMode: 'fast' }), route());
  assert.equal(route().profile, 'zhugo-nongji-koubo');
  assert.deepEqual(resolveSpeechTargets(list, route()), ['b']);
  for (const skill of ['mago', 'zhaojie', 'zhugo']) {
    for (const editMode of [undefined, 'fast', 'standard', 'detailed']) {
      const r = route('', {
        editMode,
        recovery: true,
        speech: { ...speech, skills: ['local-' + skill + '-nongji-koubo'] },
      });
      assert.deepEqual(resolveSpeechTargets(list, r), ['a', 'b']);
    }
  }
  const options = [
    { id: 'model', currentValue: model },
    { id: 'reasoning_effort', currentValue: 'max' },
  ];
  const fixed = speechCandidate(
    { ...meta, speech: { ...speech, fixedTimelineId: 'b' }, fixedTarget: true },
    'stale',
    options
  );
  assert.equal(fixed.effort, 'max');
  assert.deepEqual(resolveSpeechTargets(list, fixed), ['b']);
  assert.throws(() => resolveSpeechTargets(list, { ...fixed, fixedId: 'a' }));
  assert.deepEqual(resolveSpeechTargets(list, { text: '剪辑时间线06至07' }), ['a', 'b']);
  for (const text of [
    '剪辑时间线06到05',
    '剪辑时间线07和07',
    '剪辑时间线07及09',
    '剪辑时间线07、08',
    '剪辑时间线7至40',
    '剪辑下一个时间线',
  ])
    assert.throws(() => resolveSpeechTargets(list, { text }));
});
test('desktop skill messages preserve space-separated targets even with a different active timeline', () => {
  const index = {
    initial: '02',
    timelines: ['01', '02', '03', '04', '05', '102', '10203'].map((id) => ({ id, name: '时间线 ' + id })),
  };
  for (const [profile, numbers, expected] of [
    ['zhugo', '01 02', ['01', '02']],
    ['mago', '01 02 03', ['01', '02', '03']],
    ['zhaojie', ' ０２　０１', ['02', '01']],
    ['zhugo', '01\t02\n03', ['01', '02', '03']],
    ['zhugo', '01 02、03 和 时间线 04-05', ['01', '02', '03', '04', '05']],
    ['zhugo', '01 + 02 / 03', ['01', '02', '03']],
    ['zhugo', '01—03', ['01', '02', '03']],
    ['zhugo', '102', ['102']],
  ]) {
    const skill = 'local-' + profile + '-nongji-koubo';
    const request = 'skill “' + skill + '” 剪辑包装时间线' + numbers;
    const r = speechCandidate({ ...meta, speech: { skills: [skill], request, hasReferences: false } }, null, [
      { id: 'model', currentValue: model },
      { id: 'reasoning_effort', currentValue: 'high' },
    ]);
    assert.equal(r?.profile, skill.slice(6), request);
    assert.deepEqual(resolveSpeechTargets(index, r), expected, request);
  }
});
test('invalid timeline lists fail before binding or an edit plan request', async () => {
  for (const text of ['06 06', '06 08', '06 07 99', '07 06-05']) {
    const selected = route('', {
      speech: { ...speech, request: '剪辑包装时间线' + text },
    });
    assert.ok(selected);
    await assert.rejects(
      runBatch({
        route: selected,
        cli: async (command) => {
          assert.equal(command, 'list-timelines');
          return JSON.stringify(list);
        },
        ask: async () => assert.fail('unexpected model call'),
      }),
      /时间线编号|时间线范围/
    );
  }
  for (const text of ['06,,07', '06|07', '06-']) {
    const invalid = route('', {
      speech: { ...speech, request: '剪辑包装时间线' + text },
    });
    assert.throws(() => resolveSpeechTargets(list, invalid), /时间线/);
  }
});
test('millisecond VTT rounding at the source end does not trigger a spurious removal or retry', () => {
  const source = { id: 'clip', duration: 58.6586, speech: [[57, 58.659, '结尾']] };
  const input = { sources: [source], pauses: [], guards: [] };
  const keep = [[0, 0, source.duration]];
  assert.deepEqual(selectCuts(input, { keep }).keep, keep);
  assert.throws(() => selectCuts(input, { keep: [[0, 0, 58.65]] }), /删句缺少/);
  assert.throws(
    () => selectCuts({ ...input, guards: [{ clip: 'clip', start: 56, end: 58.659 }] }, { keep: [[0, 0, 58.65]] }),
    /保护区/
  );
});
test('questions and revisions are classified even without action words, unsupported contexts are excluded', async () => {
  for (const text of [
    '检查时间线07的剪辑效果',
    '剪辑下一条时间线',
    '剪辑时间线07，不要动时间线06',
    '剪辑时间线01 02，每条30秒',
    '剪辑时间线01 02，只改字幕',
    '剪辑时间线01 02 要多久？',
    '如何剪辑',
    '剪辑需要多久',
    '剪辑方案',
    '别剪辑',
    '如果剪辑要等我确认',
    '只剪一下字幕',
    '帮我调整剪辑',
    '复制剪辑',
    '剪辑后导出',
  ]) {
    const candidate = route('', { speech: { ...speech, request: text } });
    assert.ok(candidate);
    assert.equal(await recognizeSpeechIntent(candidate, async () => ({ intent: 'other' })), 'other');
  }
  for (const flags of [
    { hasReferences: true },
    { folderBatch: true },
    { skills: ['abc'] },
    { skills: [...speech.skills, 'second'] },
  ])
    assert.equal(route('', { speech: { ...speech, ...flags } }), undefined);
  assert.equal(speechCandidate({ ...meta, prompt: request }, '["deepseek-account","deepseek-flash"]'), undefined);
});
test('one short Flash call per instruction, including continuation, colloquial edits and multiple targets', async (t) => {
  const index = {
    initial: 'third',
    timelines: [
      { id: 'second', name: '时间线 02' },
      { id: 'third', name: '时间线 03' },
    ],
  };
  const records = [];
  let answer;
  const api = t.mock.method(globalThis, 'fetch', async (_, req) => {
    const body = JSON.parse(req.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.thinking.type, 'disabled');
    assert.equal(body.max_tokens, 128);
    assert.equal(body.messages.length, 2);
    assert.equal(body.tools, undefined);
    return {
      ok: true,
      json: async () => ({
        model: body.model,
        usage: {
          prompt_tokens: 300,
          prompt_cache_hit_tokens: 100,
          completion_tokens: 15,
        },
        choices: [
          {
            finish_reason: 'stop',
            message: { content: JSON.stringify(answer) },
          },
        ],
      }),
    };
  });
  const ask = flashClient('test-only', new AbortController().signal, records, 'off');
  for (const [text, intent, targets, ids] of [
    ['剪辑包装时间线02 03', 'edit', [2, 3], ['second', 'third']],
    ['剪辑时间线02', 'edit', [2], ['second']],
    ['继续剪辑时间线02', 'continue', [2], ['second']],
    ['时间线02那条麻烦接着弄完吧', 'continue', [2], ['second']],
    ['帮忙把这段整成能发的片子', 'edit', 'current', ['third']],
    ['时间线02到03两条一块做了吧', 'edit', [2, 3], ['second', 'third']],
  ]) {
    const candidate = route('private history', {
      speech: { ...speech, request: text },
    });
    answer = { intent, targets };
    const n = api.mock.callCount();
    assert.equal(await recognizeSpeechIntent(candidate, ask), intent);
    assert.equal(api.mock.callCount(), n + 1);
    const body = JSON.parse(api.mock.calls[n].arguments[1].body);
    assert.deepEqual(JSON.parse(body.messages[1].content), {
      request: text,
      fixed: false,
    });
    assert.deepEqual(resolveSpeechTargets(index, candidate), ids);
    assert.equal(records[n].stage, '口播意图识别');
    assert.equal(records[n].answer.usage.input, 200);
  }
});

test('ambiguous, inconsistent, malformed and failed decisions cannot initiate an edit or a tool loop', async () => {
  const selected = route();
  for (const reply of [
    null,
    {},
    { intent: 'unknown' },
    { intent: 'other', targets: [7] },
    { intent: 'clarify' },
    { intent: 'continue', targets: [6] },
    { intent: 'edit', targets: 'current' },
    { intent: 'edit', targets: [7, 6] },
  ]) {
    await assert.rejects(
      recognizeSpeechIntent(selected, async () => reply),
      /口播|时间线/
    );
  }
  await assert.rejects(
    recognizeSpeechIntent({ ...selected, text: '继续' }, async () => ({ intent: 'continue', targets: 'current' })),
    /请明确/
  );
  const fixed = { ...selected, fixed: true, fixedId: 'b' };
  assert.equal(
    await recognizeSpeechIntent(fixed, async () => ({
      intent: 'edit',
      targets: 'fixed',
    })),
    'edit'
  );
  await assert.rejects(
    recognizeSpeechIntent(fixed, async () => ({
      intent: 'edit',
      targets: [7],
    })),
    /不一致/
  );
  const skip = () => assert.fail('unexpected model call');
  assert.equal(await recognizeSpeechIntent({ ...selected, resumeOnly: true }, skip), 'resume');
  await assert.rejects(recognizeSpeechIntent({ ...selected, text: '字'.repeat(2000) }, skip), /过长/);
  let calls = 0;
  await assert.rejects(
    recognizeSpeechIntent(selected, async (_stage, _prompt, _data, opts) => {
      calls++;
      assert.equal(opts.timeout, 12000);
      throw new DOMException('timeout', 'TimeoutError');
    }),
    /识别失败/
  );
  assert.equal(calls, 1);
  await assert.rejects(
    recognizeSpeechIntent(selected, async () => {
      throw new DOMException('cancel', 'AbortError');
    }),
    { name: 'AbortError' }
  );
});

test('speech evidence cannot override gestures, unsupported intervals, value or unit changes', () => {
  const source = {
    src: 'video',
    duration: 7,
    speech: [
      [0, 2, '测试30升'],
      [4, 6, '产品'],
    ],
    totalCues: 2,
    silent: [[2, 4]],
    sceneCandidates: [3],
    motion: [[3, 18]],
  };
  const input = speechInput(
    [
      { tracks: [{ clips: [{ id: 'v', src: 'video' }] }], stage: { w: 1080, h: 1920 } },
      source,
      { guards: [{ clip: 'v', start: 2, end: 4, id: 'g', reason: 'silent-motion' }] },
    ],
    true
  );
  assert.equal(input.pauses.length, 0);
  assert.throws(() => selectCuts(input, { trim: ['p0'] }));
  assert.throws(() =>
    selectCuts(input, {
      keep: [
        [0, 0, 2],
        [0, 4, 7],
      ],
      reviewed: { g: '删' },
    })
  );
  for (const changed of ['40升', '30米']) {
    const result = proofread(input, { correct: { '0.0': ['30升', changed] } });
    assert.deepEqual(result.correct, {});
    assert.deepEqual(result.uncertain, ['0.0']);
  }
});
test('reading progress after interruption retains reservations and exact usage with cache hits', async (t) => {
  const records = [];
  const args = {
    cacheDir: await make(t),
    key: ['turn', 'a'],
    signal: new AbortController().signal,
    notify: () => {},
    records,
    ask: async (_name, _s, _d, limits) => {
      assert.ok(limits.maxTokens <= 16384);
      records.push({ answer: { usage: { input: 110, cacheRead: 890, output: 400 } } });
      return { trim: [] };
    },
  };
  const first = await speechBudget(args);
  await assert.rejects(first.request('超'.repeat(22000), {}), /预算/);
  assert.equal(records.length, 0);
  await first.request('test', {});
  const resumed = await speechBudget({
    ...args,
    ask: async () => {
      throw Error('offline');
    },
  });
  assert.equal(resumed.usage().input, 1000);
  assert.equal(resumed.usage().cached, 890);
  assert.equal(resumed.usage().output, 400);
  assert.deepEqual(resumed.state.reply, { trim: [] });
  await assert.rejects(resumed.request('', {}), /offline/);
  const retry = await speechBudget(args);
  assert.equal(retry.usage().partial, true);
  await retry.request('', {});
  await assert.rejects(retry.request('', {}), /预算/);
  assert.equal(records.length, 2); // One interrupted reservation and two completed calls.
  let time = 0;
  const clock = await speechBudget({ ...args, key: ['turn', 'b'], now: () => time });
  time = 180001;
  assert.throws(() => clock.remaining(), /耗时/);
});
test('Flash records token usage even on truncation, honors model selection and does not persist prompt or key', async (t) => {
  const records = [];
  t.mock.method(globalThis, 'fetch', async (_, req) => {
    const body = JSON.parse(req.body);
    assert.equal(body.reasoning_effort, 'max');
    assert.equal(body.max_tokens, 128);
    return {
      ok: true,
      json: async () => ({
        model: 'deepseek-flash',
        usage: { prompt_tokens: 12, prompt_cache_hit_tokens: 10, completion_tokens: 128 },
        choices: [{ finish_reason: 'length' }],
      }),
    };
  });
  const ask = flashClient('secret', new AbortController().signal, records, 'max');
  await assert.rejects(ask('a', 'prompt', { private: 'body' }, { maxTokens: 128 }), SyntaxError);
  assert.equal(records[0].answer.usage.input, 2);
  assert.equal(records[0].answer.usage.cacheRead, 10);
  assert.doesNotMatch(JSON.stringify(records), /secret|private/);
});
test('one plan per target, partial failure, resume skips committed target and reuses pending decision', async (t) => {
  const root = await make(t);
  const folder = (id) => join(root, id);
  const skill = join(root, 'profile');
  await mkdir(join(skill, 'assets'), { recursive: true });
  await writeFile(join(skill, 'assets', 'captions.vtt'), 'WEBVTT\n\nSTYLE\n::cue {color:white;}\n');
  for (const name of ['soft-pop', 'soft-whoosh']) await writeFile(join(skill, 'assets', name + '.mp3'), 'synthetic');
  for (const id of ['a', 'b']) await mkdir(folder(id));
  const records = [],
    committed = new Set(),
    scanned = [];
  let first = true;
  const cli = async (...args) => {
    if (args[0] === 'list-timelines') return JSON.stringify(list);
    if (args[0] === 'bind-timeline') {
      const id = args[2];
      return JSON.stringify({
        binding: id,
        folder: folder(id),
        rev: committed.has(id) ? 'after' : 'before',
        cues: committed.has(id) ? 1 : 0,
      });
    }
    const [, id, cmd] = args;
    if (cmd === 'analyze-media') {
      scanned.push(id);
      return [
        { tracks: [{ clips: [{ id: 'v', src: id }] }], stage: { w: 1080, h: 1920 }, base: 'base', analysis: 'sig' },
        { src: id, speech: [[0, 2, '新款上市']], totalCues: 1, duration: 3 },
        { guards: [] },
      ]
        .map((x) => JSON.stringify(x))
        .join('\n');
    }
    if (cmd === 'edit-plan') {
      const plan = JSON.parse(args[4]);
      assert.equal(plan.recipe.profile, 'zhugo-nongji-koubo');
      assert.ok(plan.recipe.sounds[0][1].startsWith('assets/related/'));
      assert.equal(plan.titles, undefined);
      if (first && id === 'b') throw Error('Not applied: interrupted');
      assert(!committed.has(id));
      committed.add(id);
      return 'Applied after · 3s\n♪ mix -17 LUFS';
    }
    assert.equal(cmd, 'verify-timeline');
    return JSON.stringify({ changed: true, cues: 1, rev: 'after' });
  };
  const ask = async (_name, _system, data) => {
    assert.equal(data.sources.length, 1);
    assert(!JSON.stringify(data).includes('assets/'));
    records.push({ answer: { usage: { input: 10, cacheRead: 12, output: 20 } } });
    return { picks: [{ id: '0.0', focus: '新款' }] };
  };
  const opts = {
    route: route('', { speech: { ...speech, request: '剪辑包装时间线06 07' } }),
    cacheDir: join(root, 'cache'),
    turnId: 'turn',
    cli,
    ask,
    records,
    skill,
  };
  const trial = {
    ...opts, turnId: 'collaboration', records: [],
    ask: async () => { throw new DOMException('timed out', 'TimeoutError'); },
    advise: async (stage) => {
      if(stage === '协作建议') return {tips:[]};
      return {picks:[{id:'0.0',focus:'新款'}], doubts:[{ids:['0.0'],reason:'确认型号'}]};
    },
    review: async questions => {
      assert.equal(questions.length,2);
      assert.equal(committed.size,0);
      return Object.fromEntries(questions.map(q=>[q.id,{label:'暂缓这条时间线'}]));
    },
  };
  const held = await runBatch(trial);
  assert(held.every(row=>row.held && row.requests===2));
  assert.equal(committed.size,0);
  scanned.length=0;
  const rows = await runBatch(opts);
  assert.match(batchSummary(rows), /mix -17/);
  assert.match(batchSummary(rows), /未完成/);
  assert.equal(rows[0].output, 20);
  assert.equal(rows[0].input, 22);
  first = false;
  await assert.rejects(
    runBatch({ ...opts, route: { ...opts.route, resumeOnly: true, text: '剪辑时间线06' } }),
    /目标已变更/
  );
  assert.equal(records.length, 2);
  const next = await runBatch({ ...opts, route: { ...opts.route, resumeOnly: true } });
  assert(next[0].reused);
  assert.equal(next[1].cues, 1);
  assert.deepEqual(scanned, ['a', 'b', 'b']);
  assert.equal(records.length, 2);
  assert.deepEqual([...committed], ['a', 'b']);
});
test('a launch topic takes precedence over an opening greeting, keeps the original form of address and value', () => {
  const input = {
    speakerHint: '张哥',
    sources: [
      {
        speech: [
          [0, 1, '哈喽大家好，'],
          [1, 2, '我是大章。'],
          [2, 3, '联合收割机'],
          [3, 5, '新款上市'],
          [5, 7, '更换容量是70升。'],
        ],
      },
    ],
  };
  const row = proofread(input, {
    correct: { 0.1: ['大章', '张哥'] },
    picks: [
      { id: '0.0', focus: '大家好' },
      { id: '0.4', focus: '容量是70升' },
    ],
  });
  assert.deepEqual(row.correct['0.1'], ['我是大章。', '我是大张。']);
  assert.deepEqual(row.uncertain, ['0.1']);
  assert.equal(row.picks.find((x) => x.id === '0.2').focus, '联合收割机');
  assert.equal(row.picks.find((x) => x.id === '0.4').focus, '70升');
  assert(!row.picks.find((x) => x.id === '0.0'));
});
test('a trailing false start needs precise evidence at the media boundary, without changing source speech', () => {
  const source = {
    duration: 5,
    speech: [
      [0, 2, '它的价格基础版的价格'],
      [4, 5, '下期见，我们再。'],
    ],
    vtt: 'WEBVTT\n\n00:00:04.000 --> 00:00:05.000\n下期见，<00:00:04.820>我们<00:00:04.950>再。\n',
  };
  const row = proofread({ sources: [source] }, {});
  assert.equal(row.correct['0.0'][1], '基础版的价格');
  assert.equal(row.correct['0.1'][1], '下期见');
  assert.equal(source.speech[1][2], '下期见，我们再。');
  assert(!proofread({ sources: [{ ...source, duration: 6 }] }, {}).correct['0.1']);
});

test('desktop dispatch uses semantic decisions before any tool loop, including after cancellation', async (t) => {
  const { AgentSession } = await import('./agents.mjs');
  const { registerLocalAgentIpc } = await import('./local-agents-ipc.mjs');
  const { logsDir } = await import('./chat-store.mjs');
  const { readFile } = await import('node:fs/promises');
  const cwd = await make(t);
  const handlers = new Map();
  registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, env: { OPENFILM_HOME: cwd }, readDeepseekKey: async () => 'test-only',
  });
  const event = { sender: { once() {}, isDestroyed: () => false, send() {} } };
  const call = (method, params) => handlers.get('desktop:local-agents:' + method)(event, params);
  t.mock.method(AgentSession.prototype, 'start', async () => ({ configOptions: [{ id: 'model', currentValue: model }] }));
  t.mock.method(AgentSession.prototype, 'cancel', async () => {});
  const regular = t.mock.method(AgentSession.prototype, 'prompt', async () => 'end_turn');
  const started = await call('start', { agent: 'deepseek', cwd });
  assert.equal(started.ok, true);
  const key = started.key;
  const send = (turnId, request) => call('prompt', {
    key, text: 'expanded prompt', meta: { ...meta, turnId, speech: { ...speech, request } },
  });
  let reply;
  const pending = Promise.withResolvers();
  const api = t.mock.method(globalThis, 'fetch', async (_, req) => {
    if (!reply) {
      pending.resolve();
      return new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(req.signal.reason)));
    }
    return { ok: true, json: async () => ({
      model: 'deepseek-flash', usage: { prompt_tokens: 120, completion_tokens: 10 },
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(reply) } }],
    }) };
  });
  const cancelled = send('local:cancel', '时间线02帮忙做一下');
  await Promise.race([pending.promise, cancelled.then(() => assert.fail('classifier skipped'))]);
  await call('cancel', { key });
  assert.equal((await cancelled).stopReason, 'cancelled');
  // No Studio connection: an edit must stop at the engine boundary without touching any project.
  reply = { intent: 'continue', targets: [2] };
  const edit = await send('local:edit', '继续剪辑时间线02');
  assert.match(edit.error, /口播引擎未取得时间线连接/);
  reply = { intent: 'clarify' };
  assert.match((await send('local:unknown', '继续')).error, /请说明/);
  assert.equal(regular.mock.callCount(), 0);
  reply = { intent: 'other' };
  assert.equal((await send('local:chat', '剪辑需要多久？')).ok, true);
  assert.equal(regular.mock.callCount(), 1);
  assert.equal(api.mock.callCount(), 4);
  const record = JSON.parse(await readFile(join(logsDir(cwd), 'local-edit.model.jsonl'), 'utf8'));
  assert.equal(record.stage, '口播意图识别');
  assert.equal(record.answer.usage.input, 120);
});

test('generic workflow accepts independent style choices from intent without changing target', async () => {
  const r = route('skill “local-cutflow-koubo” 工业科技风，配声用亲和讲解风，剪辑时间线07');
  assert.equal(r.profile, 'cutflow-koubo');
  assert.equal(
    await recognizeSpeechIntent(r, async () => ({
      intent: 'edit',
      targets: [7],
      pack: { preset: 'tech', sound: 'warm' },
    })),
    'edit'
  );
  assert.equal(r.pack.visual, 'tech');
  assert.equal(r.pack.sound, 'warm');
  assert.deepEqual(resolveSpeechTargets(list, r), ['b']);
});

test('explicit style pills carry the preset without changing batch targets or escalating partial requests', async () => {
  const pills = ['local-cutflow-koubo', 'local-cutflow-style-warm'];
  const selected = route('', {
    speech: { skills: pills, request: 'skill “local-cutflow-koubo” skill “local-cutflow-style-warm” 剪辑时间线06和07' },
  });
  assert.equal(selected.text, '剪辑时间线06和07');
  await recognizeSpeechIntent(selected, async () => ({ intent: 'edit', targets: [6, 7] }));
  assert.equal(selected.pack.preset, 'warm');
  assert.deepEqual(resolveSpeechTargets(list, selected), ['a', 'b']);
  for (const skills of [pills.slice(1), ['local-cutflow-asr'], [...pills, 'local-cutflow-motion'], [...pills, 'local-cutflow-style-fun']])
    assert.equal(route('', { speech: { ...speech, skills } }), undefined);
});
