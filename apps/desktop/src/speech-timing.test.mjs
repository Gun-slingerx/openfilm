import test from 'node:test';
import assert from 'node:assert/strict';
import { readVtt, cuePlain } from 'openfilm/kernel/webvtt';
import { timedSpeech } from './speech-timing.mjs';

const analyze = (vtt) => readVtt(vtt).cues.map((c) => [c.start, c.end, cuePlain(c.text)]);

test('splits at actual word timestamps, including tagged text and punctuation', () => {
  const vtt = 'WEBVTT\n\n00:00.100 --> 00:04.200\n<b>这个<00:00.700>工具，</b><00:01.420>可以<00:02.900>一键完成。';
  assert.deepEqual(timedSpeech(analyze(vtt), vtt, [], 4.2), {
    speech: [
      [0.1, 1.42, '这个工具，'],
      [1.42, 4.2, '可以一键完成。'],
    ],
    pauses: [],
  });
});

test('does not manufacture word times when timestamps are absent, invalid or from a stale transcript', () => {
  const raw = '大家上午好，我们先说一下。';
  const speech = [[0, 5, raw]];
  const header = 'WEBVTT\n\n00:00.000 --> 00:05.000\n';
  for (const vtt of [
    null,
    '',
    header + raw,
    header + '大家下午好，<00:02.000>我们先说一下。',
    header + '大家上午好，<00:02.000>我们<00:01.500>先说一下。',
    header + '大家上午好，<00:05.000>我们先说一下。',
  ]) {
    assert.deepEqual(timedSpeech(speech, vtt, [[3, 5]], 5), { speech, pauses: [] });
  }
});

test('keeps alphanumeric models and quantities on one screen when every component has a timestamp', () => {
  const vtt =
    'WEBVTT\n\n00:00.000 --> 00:05.000\n产品型号<00:01.100>X<00:01.300>4<00:01.600>-<00:01.900>2<00:02.100>B<00:02.350>每小时<00:02.800>产量<00:03.000>8<00:03.250>.<00:03.500>5<00:03.800>公<00:04.200>斤以上。';
  const original = analyze(vtt);
  const { speech } = timedSpeech(original, vtt, [], 5);
  assert.ok(speech.length > 1);
  assert.ok(speech.some((r) => r[2].includes('X4-2B')));
  assert.ok(speech.some((r) => r[2].includes('8.5公斤')));
  assert.equal(speech.map((r) => r[2]).join(''), original[0][2]);
});

test('only suggests measured silence outside all speech and preserves the final spoken word', () => {
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:04.100\n现在<00:01.500>结束。\n\n00:04.500 --> 00:06.000\n继续分享。';
  const original = analyze(vtt);
  const quiet = [
    [0.1, 1.3],
    [2.2, 4.4],
    [5, 5.8],
  ];
  const result = timedSpeech(original, vtt, quiet, 6);
  assert.deepEqual(result, {
    speech: [
      [0, 2.3, '现在结束。'],
      [4.5, 6, '继续分享。'],
    ],
    pauses: [[2.56, 4.04]],
  });
  assert.deepEqual(original, analyze(vtt));
  assert.deepEqual(timedSpeech(original, vtt, [], 6), { speech: original, pauses: [] });
});

test('uses a genuine silent break within a cue and leaves short gaps untouched', () => {
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:06.000\n第一<00:00.700>个问题<00:04.000>现在<00:05.000>回答';
  const result = timedSpeech(
    analyze(vtt),
    vtt,
    [
      [1.5, 3.8],
      [6, 6.8],
    ],
    7
  );
  assert.deepEqual(result, {
    speech: [
      [0, 1.6, '第一个问题'],
      [4, 6, '现在回答'],
    ],
    pauses: [[1.86, 3.44]],
  });
});

test('cleans hesitations for display, with exact word starts and no new cuts in the audio', () => {
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:03.000\n呃，<00:01.500>我们<00:01.800>呃<00:02.100>开始。';
  const speech = analyze(vtt);
  const result = timedSpeech(speech, vtt, [[0, 1.4]], 3);
  assert.deepEqual(result, { speech: [[1.5, 3, '我们开始。']], pauses: [] });
  assert.deepEqual(speech, analyze(vtt));
});

test('does not invent a start time without a word clock, strip meaning, or leave a filler-only screen', () => {
  const rows = [
    [0, 3, '呃，我们试试看。'],
    [3, 5, '呃逆也叫打呃。'],
    [5, 6, '说“呃”这个字。'],
    [6, 8, '呃……'],
  ];
  assert.deepEqual(timedSpeech(rows, null, [[6, 8]], 8), {
    speech: [[0, 3, '我们试试看。'], rows[1], rows[2]],
    pauses: [],
  });
});

test('a timed introduction stays separate from the long phrase and the next screen skips a hesitation', () => {
  const vtt =
    'WEBVTT\n\n00:00.000 --> 00:04.800\n请大家注意<00:00.600>目前<00:01.000>车辆的<00:01.500>最大<00:01.900>载重<00:02.700>呃<00:03.100>已经<00:03.500>达到<00:04.000>五吨。';
  const { speech } = timedSpeech(analyze(vtt), vtt, [], 5);
  assert.deepEqual(speech, [
    [0, 0.6, '请大家注意'],
    [0.6, 2.7, '目前车辆的最大载重'],
    [3.1, 4.8, '已经达到五吨。'],
  ]);
});
