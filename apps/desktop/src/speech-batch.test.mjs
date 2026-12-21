import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatedLines, compileSpeech, isSpeechBatchCandidate, runBatch } from './speech-batch.mjs';
const style = 'WEBVTT\n\nREGION\nid:main\n\nSTYLE\n::cue {color: white;}\n';
const input = {
  sources: [
    {
      id: 'a',
      duration: 5,
      speech: [
        [0, 1, '再来'],
        [2, 4, '机由，试试'],
      ],
    },
  ],
  guards: [],
  sounds: ['嗖'],
};
const choice = {
  keep: [[0, 1, 5]],
  correct: { 0.1: ['由', '油'] },
  focus: { 0.1: '机油' },
  titles: [['0.1', 'normal', '演示', '嗖']],
};
test('map original sentence IDs and sound cues after trimming', () => {
  const p = compileSpeech(input, choice, style);
  assert.deepEqual(p.recipe.captions, [[1, 3, '<c.fm-key>机油</c> 试试', 'region:main']]);
  assert.deepEqual(p.sounds, [[0, '嗖']]);
  assert.equal(p.titles[0].kind, 'type');
  assert.equal(p.titles[0].at, 1);
});
test('reject crossing speech, invalid edits and loss of an untranscribed demonstration', () => {
  assert.throws(() => compileSpeech(input, { ...choice, keep: [[0, 3, 5]] }, style), /crosses/);
  assert.throws(() => compileSpeech(input, { ...choice, correct: { 0.1: '再来机油' } }, style), /correction/);
  assert.throws(
    () =>
      compileSpeech(
        { ...input, guards: [{ id: 'g', clip: 'a', start: 0, end: 1, reason: 'untranscribed' }] },
        { ...choice, reviewed: { g: 'cut' } },
        style
      ),
    /protected/
  );
});
test('only run on matching skill, mode and official model', () => {
  const meta = {
    prompt: 'skill “local-zhaojie-nongji-koubo” 剪辑时间线01 和 02',
    editMode: 'standard',
    turn: { localAgent: { model: 'DeepSeek V4.1-Flash-1214 · High' } },
  };
  const model = '["deepseek-official","deepseek-flash"]';
  assert(isSpeechBatchCandidate(meta, model));
  assert(!isSpeechBatchCandidate({ ...meta, fixedTarget: 'x' }, model));
  assert(!isSpeechBatchCandidate(meta, 'other'));
});
test('reject duplicate, cross-conversation and ambiguous destinations before binding', async () => {
  for (const targets of [[], ['a'], ['a', 'a'], ['a', 'x']]) {
    const cli = async (action) => {
      assert.equal(action, 'list-timelines');
      return JSON.stringify({ timelines: [{ id: 'a' }, { id: 'b' }] });
    };
    assert.equal(await runBatch({ cli, ask: async () => ({ targets }) }), null);
  }
});
test('review overlapping dialogue across tagged subtitles without deleting it', () => {
  const cues = [
    [0, 2, '先说一下<c.fm-key>安装方法</c>'],
    [2, 5, '接着说 先说一下安装方法'],
  ];
  assert.equal(repeatedLines(cues).length, 1);
  assert.equal(cues.length, 2);
  assert.deepEqual(
    repeatedLines([
      [0, 2, '检查刹车'],
      [2, 5, '装上轮胎'],
    ]),
    []
  );
});
