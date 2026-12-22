import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';

// Exercise the real chat session gate without Electron, project files or a network client.
const runner = new URL('../src/lib/local-agent-run.ts', import.meta.url);
registerHooks({
  resolve(name, context, next) {
    if (name === '@/i18n') return { shortCircuit: true, url: 'data:text/javascript,export const translate = x => x' };
    if (name.startsWith('@/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
    if (name.startsWith('.') && !/\.[a-z]+$/.test(name) && context.parentURL?.endsWith('.ts')) return next(name + '.ts', context);
    return next(name, context);
  },
  load(url, context, next) {
    if (url !== runner.href) return next(url, context);
    // The turn class uses constructor parameter properties, beyond Node's strip-only TypeScript support.
    return { shortCircuit: true, format: 'module', source: stripTypeScriptTypes(readFileSync(runner, 'utf8'), { mode: 'transform' }) };
  },
});

const calls = [];
let resumed = false;
const bridge = {
  onEvent: () => () => {},
  async start(agent, cwd, resume, meta) {
    calls.push(['start', resume, meta.speech?.engineResume]);
    return { ok: true, key: meta.turnId, info: { resumed, sessionId: resumed ? resume : 'new' } };
  },
  async close() { calls.push(['close']); },
  async prompt(key, text, meta) {
    calls.push(['prompt', text, meta.speech?.engineResume]);
    return { ok: false, error: 'engine unavailable' };
  },
};
globalThis.window = { openfilmDesktop: { localAgents: bridge }, addEventListener() {} };
const { LocalAgentTurn, runLocalAgentTurn } = await import(runner.href);
const speech = { request: '剪辑时间线07', skills: ['zhugo-nongji-koubo'], hasReferences: false };
let serial = 0;
function resumeTurn({ checkpoint = true, overrides = {}, agent = 'deepseek' } = {}) {
  calls.length = 0;
  const id = 'fixture' + ++serial;
  const initial = new LocalAgentTurn(id, agent, 0);
  initial.apply({ sessionUpdate: 'tool_call', kind: 'execute', title: '剪辑', toolCallId: 'edit' });
  if (checkpoint) initial.apply({ sessionUpdate: 'tool_call_update', toolCallId: 'edit', status: 'failed',
    _meta: { cutflowSpeech: { stage: '停止，待处理' } } });
  const turn = new LocalAgentTurn(id, agent, 0, initial.items);
  turn.lastEventAt = 0;
  const meta = { agent, recovery: true, speech, turnId: id, sessionId: id, turn: { id, sessionId: id }, ...overrides };
  return runLocalAgentTurn({ projectId: 'fixture', conversation: id, resume: 'old', cwd: '/fixture',
    agent, text: 'expanded prompt and partial reply', turn, meta });
}

test('only a confirmed engine turn resumes on a replacement session, without history or fallback on error', async () => {
  for (resumed of [false, true]) {
    await assert.rejects(resumeTurn(), /engine unavailable/);
    assert.deepEqual(calls, [['start', 'old', true], ['prompt', speech.request, true]]);
  }
});

test('normal recovery still needs its original Harness session', async () => {
  resumed = false;
  for (const input of [{ checkpoint: false }, { agent: 'codex' }, { overrides: { turnId: 'another' } },
    { overrides: { speech: { ...speech, hasReferences: true } } }, { overrides: { speech: undefined } }]) {
    await assert.rejects(resumeTurn(input), /recoveryUnavailable/);
    assert.deepEqual(calls, [['start', 'old', undefined], ['close']]);
  }
});

test('a new attempt and a handoff keep their normal prompt', async () => {
  resumed = false;
  for (const overrides of [{ recovery: undefined }, { handoff: true }]) {
    await assert.rejects(resumeTurn({ overrides }), /engine unavailable/);
    assert.deepEqual(calls, [['start', 'old', undefined], ['prompt', 'expanded prompt and partial reply', undefined]]);
  }
});
