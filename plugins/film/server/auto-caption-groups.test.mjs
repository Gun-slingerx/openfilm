import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGroups } from '../lib/caption-groups.mjs';
import { autoGroups } from './auto-caption-groups.mjs';

const sample = (...texts) => ({ notes: [], cues: texts.map((text, i) => ({ start: i * 4, end: i * 4 + 3, text })) });
const profile = 'zhugo-nongji-koubo';
test('automatic templates keep ordinary speech and exact punctuation', () => {
  const v = sample(
    '新款的2204-6W',
    '180马力。',
    '新款对比老款',
    '怎么开？这样开',
    '记住：先检查',
    '第一、加油，第二、启动，第三、作业',
    '省时、省油、省心',
    '注意：先熄火',
    '我给大家看一下',
    '2025-2026'
  );
  const result = autoGroups(v, { profile });
  assert.deepEqual(
    result.map((r) => r.preset),
    ['model_number', 'number_emphasis', 'comparison', 'qa', 'title_subtitle', 'staircase', 'stack', 'tag']
  );
  assert.equal(readGroups(v).size, 8);
  assert.ok(result.every((r) => r.timing === 'sentence'));
  const saved = structuredClone(v);
  assert.deepEqual(autoGroups(v, { profile }), []);
  assert.deepEqual(v, saved);
});
test('inline words use finished offsets with customer styling', () => {
  const v = sample('新款的<00:00:01.040>2204<00:00:01.600>-6W');
  assert.equal(autoGroups(v, { profile })[0].timing, 'words');
  const g = readGroups(v).get(v.cues[0]);
  assert.deepEqual(
    g.elements.map((e) => [e.text, e.offset, e.color, e.row]),
    [
      ['新款的', 0, '#ffffff', 0],
      ['2204', 1.04, '#ffffff', 1],
      ['-6W', 1.6, '#fff1b0', 1],
    ]
  );
});
test('semantic picks take precedence, preserve manual edits and respect skips, spacing and repeats', () => {
  const v = sample('100马力', '先看这边再看那边', '200马力', '100马力', '100马力', '<c.hot>12吨</c>');
  v.cues[0].start = 2;
  const pick = { cueIndex: 1, preset: 'comparison', parts: ['先看这边', '再看那边'], side: 'right' };
  assert.deepEqual(
    autoGroups(v, { profile: 'speech', picks: [pick], skip: [2] }).map((r) => r.cueIndex),
    [1, 3]
  );
  const saved = structuredClone(v);
  assert.equal(readGroups(v).get(v.cues[1]).align, 'right');
  autoGroups(v, { profile, picks: [{ ...pick, side: 'left' }], skip: [2] });
  assert.deepEqual(v, saved);
  assert.throws(() => autoGroups(v, { profile, picks: [{ ...pick, parts: ['错', '字'] }] }), /original text/);
});

test('trim and speed map source words, but overlapping matching voices are ambiguous', async (t) => {
  const { sourceWords } = await import('./auto-caption-groups.mjs');
  const { writeFile, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const root = await mkdtemp(join(tmpdir(), 'group-words-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(
    join(root, 'speech.vtt'),
    'WEBVTT\n\n00:00:02.000 --> 00:00:06.000\n新款的<00:00:03.000>2204<00:00:04.000>-6W\n'
  );
  const assets = { path: (src) => join(root, src), inspect: async () => ({ hasAudio: true, stamp: [0, 0] }) };
  const clip = { src: 'speech.mp4', at: 1, time: [2, 6], speed: 2 };
  const v = sample('新款的2204-6W');
  v.cues[0].start = 1;
  const lookup = async (clips) => sourceWords({ tracks: [{ clips }] }, assets);
  assert.equal((await lookup([clip, clip]))(v.cues[0], v.cues[0].text), undefined);
  autoGroups(v, { profile }, await lookup([clip, { ...clip, muted: true }]));
  assert.deepEqual(
    readGroups(v)
      .get(v.cues[0])
      .elements.map((e) => e.offset),
    [0, 0.5, 1]
  );
});

test('a scoped request only touches selected speech and uses the chosen free space', () => {
  const v = sample('新款的2204-6W', '100马力');
  autoGroups(v, {
    profile,
    picksOnly: true,
    picks: [{ cueIndex: 1, preset: 'number_emphasis', parts: ['100', '马力'], y: 36 }],
  });
  const groups = readGroups(v);
  assert.equal(groups.size, 1);
  assert.equal(groups.get(v.cues[1]).y, 36);
});

test('focus follows the spoken differentiator, not the first slot, and compares without extending cues', () => {
  const v = sample('选的是一个单宽胎', '然后左手边这款', '双胎版的啊', '又差了将近好几个W');
  const original = v.cues.map((c) => [c.start, c.end, c.text]);
  const picks = [
    { cueIndex: 2, focus: '双胎版', compareWith: 0 },
    { cueIndex: 0, focus: '单宽胎' },
    { cueIndex: 3, focus: '将近好几个W' },
  ];
  const report = autoGroups(v, { profile, picks, picksOnly: true });
  assert.equal(report[1].compareWith, 0);
  const groups = readGroups(v);
  assert.equal(groups.size, 3);
  assert.equal(groups.has(v.cues[1]), false);
  assert.deepEqual(groups.get(v.cues[2]).recall, { text: '单宽胎', index: 0 });
  for (const p of picks) {
    const elements = groups.get(v.cues[p.cueIndex]).elements;
    assert.equal(elements.toSorted((a, b) => b.size - a.size)[0].text, p.focus);
  }
  assert.deepEqual(
    v.cues.map((c) => [c.start, c.end, c.text]),
    original
  );
  assert.deepEqual(autoGroups(v, { profile, picks }), []);
});

test('reject invented facts, filler, distant pairs and future references before writing', () => {
  for (const picks of [
    [{ cueIndex: 0, focus: '300马力' }],
    [{ cueIndex: 0, focus: '这个' }],
    [
      { cueIndex: 0, focus: '座椅', compareWith: 1 },
      { cueIndex: 1, focus: '空调' },
    ],
    [
      { cueIndex: 0, focus: '座椅' },
      { cueIndex: 4, focus: '空调', compareWith: 0 },
    ],
  ]) {
    const v = sample('这个座椅', '恒温空调', '这边', '再看', '手动空调');
    assert.throws(() => autoGroups(v, { profile, picks }), /autoGroups/);
    assert.deepEqual(v.notes, []);
  }
});

test('multiline packaging, short tails and repeated comparisons', () => {
  const v = sample('你像这个\n气悬浮座椅', '老款经济又实惠的', '新款和老款', '新款与老款', '选的是一个单宽胎');
  const picks = [
    { cueIndex: 0, focus: '气悬浮座椅' },
    { cueIndex: 1, focus: '经济又实惠' },
    { cueIndex: 2, preset: 'comparison', parts: ['新款', '和老款'] },
    { cueIndex: 3, preset: 'comparison', parts: ['新款', '与老款'] },
    { cueIndex: 4, preset: 'title_subtitle', parts: ['选的是一个', '单宽胎'] },
  ];
  const report = autoGroups(v, { profile, picks });
  assert.deepEqual(
    report.map((r) => r.cueIndex),
    [0, 1, 2, 4]
  );
  assert.equal(report.at(-1).focus, '单宽胎');
  const groups = readGroups(v);
  assert.deepEqual(
    groups.get(v.cues[1]).elements.map((e) => e.row),
    [0, 0, 0]
  );
  assert.equal(
    groups
      .get(v.cues[0])
      .elements.map((e) => e.text)
      .join(''),
    v.cues[0].text
  );
});

test('speech engine links the old value to the spoken new value while preserving legacy groups', () => {
  const picks = [{ cueIndex: 0, focus: '40升' }, { cueIndex: 1, focus: '90升', compareWith: 0 }];
  for (const syncRecall of [true, false]) {
    const v = sample('双喷头40升', '是每分钟<00:00:04.520>90升');
    autoGroups(v, { profile, picks }, undefined, { syncRecall });
    const g = readGroups(v).get(v.cues[1]);
    assert.equal(g.elements[g.recall.index].offset, 0.52);
    assert.deepEqual(g.recall, { text: '40升', index: 1, ...(syncRecall ? { sync: true } : {}) });
  }
});
