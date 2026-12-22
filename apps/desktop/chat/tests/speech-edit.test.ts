import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechProgress, speechRoute, usageSummary } from '../src/lib/speech-edit.ts';

const message = {
  instruction: 'skill “local-zhugo-nongji-koubo” 剪辑时间线07',
  skills: ['local-zhugo-nongji-koubo'], files: [], refs: [],
};

test('a skill by itself is not an attachment, and Studio references and files stay out of route data', () => {
  const intent = { request: message.instruction, skills: message.skills, hasReferences: false };
  assert.deepEqual(speechRoute(message), intent);
  for (const extra of [{ refs: [{ name: 'ref.jpg' }] }, { files: [{ path: 'private.mov' }] }]) {
    assert.deepEqual(speechRoute({ ...message, ...extra }), { ...intent, hasReferences: true });
  }
});

test('batch metadata uses the explicit id and original message, never the appended task text', () => {
  const fixed = { ...message, fixedTarget: true, instruction: message.instruction + '\n本批次只处理时间线 01。' };
  assert.equal(speechRoute(fixed), undefined);
  for (const folder of [true, false]) {
    const batchTarget = { timeline: 'tl-0007', request: message.instruction, folder };
    assert.deepEqual(speechRoute({ ...fixed, batchTarget }), {
      request: message.instruction, skills: message.skills, hasReferences: false, fixedTimelineId: 'tl-0007', folderBatch: folder,
    });
  }
});

test('speech checkpoints retain only public labels and valid budget counters', () => {
  for (const bad of [null, {}, { cutflowSpeech: { stage: '  ' } }, { cutflowSpeech: { stage: [] } }]) {
    assert.equal(speechProgress(bad), undefined);
  }
  const snapshot = { timeline: '时间线 07', stage: '剪辑决策', route: '口播剪辑', requests: 1, maxRequests: 3,
    elapsedMs: 42000, maxMs: 180000, input: 210, cached: 90, maxInput: 800, output: 30, maxOutput: 400 };
  assert.deepEqual(speechProgress({ cutflowSpeech: { ...snapshot, transcript: 'private', rawOutput: 'private' } }), snapshot);
  assert.deepEqual(speechProgress({ cutflowSpeech: { stage: '决策', cached: -1, requests: NaN, input: Infinity, partial: true } }),
    { stage: '决策', partial: true });
  assert.equal(usageSummary(snapshot), '模型调用 1/3 次 · 输入 210/800 · 缓存读取 90 · 非缓存 120 · 输出 30/400');
  assert.match(usageSummary({ ...snapshot, partial: true }), /^含预留额度/);
});

test('settled usage distinguishes partial records from reservations and does not add cache hits twice', () => {
  assert.equal(usageSummary({ requests: 2, input: 300, output: 0, cached: 300, partial: true }),
    '部分记录 · 模型调用 2 次 · 输入 300 · 缓存读取 300 · 非缓存 0 · 输出 0');
  assert.equal(usageSummary({ requests: 0 }), '模型调用 0 次');
  assert.equal(usageSummary({}), '');
});
