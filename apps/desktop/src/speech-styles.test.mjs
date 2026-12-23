import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuePlain, readVtt, writeVtt } from 'openfilm/kernel/webvtt';
import { compileStyledSpeech } from './speech-styles.mjs';
import { zoomShots } from '../../../plugins/film/server/edit-plan.mjs';
import { expandRecipe } from '../../../plugins/film/server/speech-recipe.mjs';
import { autoGroups } from '../../../plugins/film/server/auto-caption-groups.mjs';
import { readGroups } from '../../../plugins/film/lib/caption-groups.mjs';
import { captionChecks } from '../../../plugins/film/server/edit-checks.mjs';
import { guardPlan } from '../../../plugins/film/server/media-analysis.mjs';

const zhu = 'zhugo-nongji-koubo',
  ma = 'mago-nongji-koubo';
const style =
  'WEBVTT\n\nSTYLE\n::cue { --in: ref-rise; }\n::cue(#zg-hero-example) { --size: 7.2cqmin; }\n@keyframes ref-slide { from { opacity: 0; } to { opacity: 1; } }\n';
const maStyle =
  'WEBVTT\n\nREGION\nid:main\nwidth:70%\nlines:2\nregionanchor:50%,100%\nviewportanchor:45%,76%\n\nREGION\nid:top\nwidth:70%\nlines:2\nregionanchor:50%,100%\nviewportanchor:45%,22%\n\nSTYLE\n::cue { --in: bs-rise; }\n::cue(.bs-key) { color: #fff588; }\n';
const src = {
  sources: [
    {
      id: 'camera',
      duration: 12,
      speech: [
        [0, 1, '准备'],
        [1.5, 3, '新款的2204-6W。'],
        [3.2, 4.5, '注意，别碰开关。'],
        [6, 8, '油泵的流量是每分钟90升，'],
        [8.1, 10, '四喷头每分钟100升！'],
        [10.6, 11.9, '看看这个机由。'],
      ],
    },
  ],
  sounds: [
    'soft-pop.mp3',
    'soft-whoosh.mp3',
    'community-sound-bouncy-button-pop-6d88e6.mp3',
    'community-sound-whoosh-short.m4a',
  ],
  guards: [],
};
const plan = {
  keep: [
    [0, 1.4, 4.8],
    [0, 5.7, 12],
  ],
  correct: { 0.5: ['机由', '机油'] },
  focus: { 0.2: '开关', 0.5: '机油' },
  picks: [
    { id: '0.1', preset: 'model_number', parts: ['新款的', '2204', '-6W'], side: 'left' },
    { id: '0.3', focus: '90升' },
    { id: '0.4', focus: '100升', compareWith: '0.3' },
  ],
  zoom: ['0.3'],
};
const main = [{ clips: [{ id: 'camera', src: 'assets/video.mp4' }] }];
const assets = { inspect: async () => ({ duration: 0.5 }) };
const expand = (compiled) =>
  expandRecipe(
    {
      recipe: {
        ...compiled.recipe,
        sounds: compiled.sounds.map(([i, name, ...args]) => [i, 'assets/' + name, ...args]),
      },
    },
    main,
    assets,
    null,
    'fast'
  );

function renderGroups(speech) {
  const vtt = {
    notes: [],
    styles: speech.styles,
    regions: speech.regions,
    cues: speech.cues.map(([start, end, text, settings], i) => ({ id: 'c' + (i + 1), start, end, text, settings })),
  };
  const reports = autoGroups(vtt, speech.autoGroups, () => (offset) => ({ 3: 0.58, 7: 1.08 }[offset]));
  const roundtrip = readVtt(writeVtt(vtt));
  const warnings = [];
  captionChecks(roundtrip, warnings, []);
  assert.deepEqual(warnings, []);
  return { reports, groups: [...readGroups(roundtrip).values()], cues: roundtrip.cues };
}

test('Zhu preserves timed model parts, cross-sentence comparison and editable source text after two trims', async () => {
  const compiled = compileStyledSpeech(src, plan, style, zhu);
  assert.equal(compiled.duration, 9.7);
  assert.deepEqual(compiled.recipe.zoom, [[1, 1.12]]);
  assert.deepEqual(compiled.recipe.keep, [
    ['camera', 1.4, 4.8],
    ['camera', 5.7, 12],
  ]);
  assert.deepEqual(compiled.recipe.captions[0], [0.1, 1.6, '新款的2204-6W', 'region:main']);
  assert.equal(compiled.recipe.captions[2][0], 3.7);
  assert.match(compiled.recipe.captions.at(-1)[2], /<c.key>机油<\/c>/);
  assert.ok(compiled.recipe.styles.every((s) => !/\n\s*\n|zg-hero-example/.test(s)));
  assert.match(compiled.recipe.styles.join('\n'), /#c5.*ref-slide/);
  const { tracks } = await expand(compiled);
  assert.deepEqual(tracks[0].zoom, [[1, 1.12]]);
  const { groups, reports, cues } = renderGroups(tracks[1]);
  assert.equal(groups.length, 3);
  assert.equal(reports[0].timing, 'words');
  assert.equal(groups[0].preset, 'model_number');
  assert.deepEqual(
    groups[0].elements.map((e) => [e.text, e.offset, e.row, e.motion]),
    [
      ['新款的', 0, 0, 'left'],
      ['2204', 0.48, 1, 'pop'],
      ['-6W', 0.98, 1, 'right'],
    ]
  );
  assert.equal(groups[2].recall.text, '90升');
  assert.equal(cuePlain(cues[3].text), '四喷头每分钟100升');
  assert.equal(cuePlain(cues[4].text), '看看这个机油');
  assert.equal(src.sources[0].speech[5][2], '看看这个机由。');
  assert.deepEqual(tracks[2].clips[0], { src: 'assets/soft-whoosh.mp3', volume: 0.3, at: 0.2, time: [0, 0.38] });
  assert.ok(tracks[2].clips.some((c) => c.at === 3.86 && c.volume === 0.65));
});
test('Ma preserves warm template, warning treatment and file-specific gains and trims', async () => {
  const compiled = compileStyledSpeech(
    src,
    {
      ...plan,
      sounds: [
        ['0.1', 'whoosh'],
        ['0.2', 'pop'],
        ['0.5', 'pop'],
      ],
    },
    maStyle,
    ma
  );
  assert.equal(compiled.recipe.regions.length, 2);
  assert.match(compiled.recipe.captions[1][2], /bs-key.bs-red/);
  assert.match(compiled.recipe.styles.join('\n'), /#c2.*bs-hero/);
  assert.match(compiled.recipe.styles.join('\n'), /#c5.*bs-pop/);
  const { tracks } = await expand(compiled);
  const { groups } = renderGroups(tracks[1]);
  assert.equal(groups[0].elements[1].font, 'song');
  assert.equal(groups[0].elements[1].size, 102);
  assert.deepEqual(
    tracks[2].clips.map((c) => [c.at, c.time, c.volume]),
    [
      [0.2, [0.03, 0.18], 0.075],
      [1.94, [0, 0.48], 0.5],
      [8.44, [0, 0.48], 0.32],
    ]
  );
});
test('invalid group instructions never replace or shorten the underlying sentence; punctuation and dimensions stay legible', () => {
  const compiled = compileStyledSpeech(
    {
      ...src,
      sources: [
        {
          id: 'one',
          duration: 5,
          speech: [
            [0, 0.5, '别动！'],
            [0.5, 2, '型号：704-B。'],
            [2, 5, '现在的轮胎是16.9/14-30，价格是3.5万元。'],
          ],
        },
      ],
    },
    {
      keep: [[0, 0, 5]],
      picks: [
        { id: '0.0', focus: '别动' },
        { id: '0.1', preset: 'model_number', parts: ['型号', '丢字'] },
      ],
      focus: { 0.2: '3.5万元' },
    },
    style,
    zhu
  );
  assert.deepEqual(compiled.recipe.picks, []);
  const text = compiled.recipe.captions.map((c) => cuePlain(c[2]).replace(/\s/g, ''));
  assert.deepEqual(text, ['别动', '型号704-B', '现在的轮胎是16.9/14-30价格是3.5万元']);
});
test('silent motion must be locally marked low before allowing zoom, and remains protected against cutting', async () => {
  const g = { id: 'g1', index: 0, clip: 'camera', reason: 'silent-motion', start: 6.2, end: 7.2 };
  const compile = (guard, mods = {}) =>
    compileStyledSpeech({ ...src, guards: [guard] }, { ...plan, ...mods }, style, zhu);
  const normal = compile(g);
  assert.equal(normal.recipe.zoom, undefined);
  assert.ok(!normal.sounds.some(([i]) => i === 2));
  const small = compile({ ...g, lowMotion: true });
  assert.deepEqual(small.recipe.zoom, [[1, 1.12]]);
  assert.equal(compile({ ...g, reason: 'movement', lowMotion: true }).recipe.zoom, undefined);
  assert.equal(compile({ ...g, reason: 'sound' }).recipe.zoom, undefined);
  const quietEdge = compile({ ...g, reason: 'sound', lowMotion: true });
  assert.deepEqual(quietEdge.recipe.zoom, [[1, 1.12]]);
  assert.ok(quietEdge.sounds.some(([i]) => i === 2));
  assert.throws(() => compile({ ...g, reason: 'sound', lowMotion: true }, { keep: [[0, 1.4, 4.8]] }), /protected/);
  const expanded = await expand(small);
  guardPlan({ value: { tracks: main } }, { ...expanded, analysis: 'analysis' }, { token: 'analysis', guards: [g] });
  assert.throws(() => compile({ ...g, lowMotion: true }, { keep: [[0, 1.4, 4.8]] }), /protected/);
  assert.throws(
    () => compile({ ...g, reason: 'untranscribed' }, { keep: [[0, 1.4, 4.8]], reviewed: { g1: 'looks quiet' } }),
    /protected/
  );
});
test('reject crossings, repeated source ranges and invalid corrections without changing Zhao compilation', () => {
  const compile = (op) => compileStyledSpeech(src, { ...plan, ...op }, style, zhu);
  assert.throws(() => compile({ keep: [[0, 2, 4.8]] }), /crosses/);
  assert.throws(
    () =>
      compile({
        keep: [
          [0, 1.4, 4.8],
          [0, 4.6, 12],
        ],
      }),
    /overlapping/
  );
  assert.throws(() => compile({ correct: { 0.5: ['机油', '未知型号'] } }), /correction/);
  assert.throws(() => compile({ sounds: [['0.3', '../../fake.mp3']] }), /unknown sound/);
  assert.throws(() => compileStyledSpeech(src, plan, style, 'zhaojie-nongji-koubo'), /unsupported/);
  assert.deepEqual(compileStyledSpeech({ ...src, sounds: [] }, plan, style, zhu).sounds, []);
});
test('only selected retained shots get a centered punch-in; preserve custom framing', () => {
  const stage = { w: 1080, h: 1920 };
  const clips = [
    { src: 'a', time: [0, 6.4] },
    { src: 'a', time: [6.85, 29.15], box: { x: 0, y: 0, ...stage } },
  ];
  zoomShots(clips, [[1, 1.12]], stage);
  assert.deepEqual(clips[1].box, { x: -64.8, y: -115.2, w: 1209.6, h: 2150.4 });
  assert.deepEqual(clips[1].time, [6.85, 29.15]);
  assert.equal(clips[0].box, undefined);
  assert.throws(() => zoomShots(clips, [[1, 1.12]], stage), /custom framing/);
  for (const zoom of [
    [[0, 1.3]],
    [[2, 1.12]],
    [[0, null]],
    [
      [0, 1.1],
      [0, 1.1],
    ],
  ])
    assert.throws(() => zoomShots([{}], zoom, stage), /Invalid zoom/);
});
test('recipe keeps old sound format, uses trimmed length for lane packing and rejects invalid timings', async () => {
  const run = (sounds) => expand({ recipe: { captions: [[0, 1, 'test']] }, sounds });
  const { tracks } = await run([
    [0, 'soft-pop.mp3', 0.5, 0.01, [0, 0.14]],
    [0, 'soft-pop.mp3', 0.4, 0.15],
  ]);
  assert.equal(tracks.length, 2);
  assert.deepEqual(tracks[1].clips[1], { src: 'assets/soft-pop.mp3', volume: 0.4, at: 0.15 });
  for (const trim of [[0.5, 0.4], [0, 1], [-0.2, 0.2], [0, 0], null])
    await assert.rejects(run([[0, 'soft-pop.mp3', 0.5, 0, trim]]), /sound trim/);
});

test('a real word boundary after a removed take moves the effect with its group, never an inferred syllable time', () => {
  const vtt = 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\n新款的<00:00:02.100>2204<00:00:02.550>-6W。\n';
  const compile = (text) =>
    compileStyledSpeech(
      { ...src, sources: [{ ...src.sources[0], vtt: text }] },
      { ...plan, sounds: [['0.1', 'pop']] },
      style,
      zhu
    );
  const timed = compile(vtt);
  assert.equal(timed.sounds[0][3], 0.76);
  assert.ok(
    timed.checks.length === 6 &&
      timed.checks.every((t, i) => t >= 0 && t < timed.duration && (!i || t > timed.checks[i - 1]))
  );
  assert.equal(compile(vtt.replace('<00:00:02.550>', '')).sounds[0][3], 0.16);
  assert.equal(compile(vtt.replace('2204', '2205')).sounds[0][3], 0.16);
  assert.equal(compile(vtt.replace('01.500', '01.250')).sounds[0][3], 0.16);
});

test('automatic numeric layouts do not split labels from units or break a linked comparison', () => {
  const input = {
    ...src,
    sources: [
      {
        id: 'one',
        duration: 6,
        speech: [
          [0, 2, '新款的2204-6W'],
          [2, 3, '30升'],
          [3, 4, '60升'],
          [4, 6, '120马力'],
        ],
      },
    ],
  };
  const picks = [
    { id: '0.0', focus: '2204-6W' },
    { id: '0.1', focus: '30升' },
    { id: '0.2', focus: '60升', compareWith: '0.1' },
    { id: '0.3', focus: '120马力' },
  ];
  const { recipe } = compileStyledSpeech(input, { keep: [[0, 0, 6]], picks }, style, zhu);
  assert.deepEqual(recipe.picks[0], { cueIndex: 0, preset: 'model_number', parts: ['新款的', '2204', '-6W'] });
  assert.equal(recipe.picks[1].focus, '30升');
  assert.equal(recipe.picks[2].compareWith, 1);
  assert.deepEqual(recipe.picks[3], { cueIndex: 3, preset: 'number_emphasis', parts: ['120', '马力'] });
});

test('filler-only rows fall back to inline emphasis; real headings still use groups', async () => {
  const input = {
    ...src,
    sources: [
      {
        id: 'one',
        duration: 8,
        speech: [
          [0, 2, '是每分钟90升。'],
          [2, 4, '下方私信我，咱们来'],
          [4, 6, '流量是每分钟90升'],
          [6, 8, '来看看，液压浮动啊。'],
        ],
      },
    ],
  };
  const picks = ['每分钟90升', '下方私信我', '每分钟90升', '液压浮动'].map((focus, i) => ({ id: '0.' + i, focus }));
  const result = compileStyledSpeech(input, { keep: [[0, 0, 8]], picks }, style, zhu);
  assert.deepEqual(result.recipe.picks, [{ cueIndex: 2, focus: '每分钟90升' }]);
  const { tracks } = await expand(result);
  const { groups, cues } = renderGroups(tracks[1]);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    cues.map((c) => cuePlain(c.text)),
    ['是每分钟90升', '下方私信我 咱们来', '流量是每分钟90升', '来看看 液压浮动啊']
  );
  assert.equal(cues[0].text, '是<c.key>每分钟90升</c>');
  assert.equal(cues[1].text, '<c.key>下方私信我</c> 咱们来');
});

test('six interchangeable packs share Zhu cut decisions, cue times, corrections and grouping across IPs', async () => {
  const { packNames } = await import('openfilm/kernel/speech-packs');
  const original = compileStyledSpeech(src, plan, style, zhu).recipe;
  const plain = (r) => r.captions.map(([a, b, s]) => [a, b, s.replace(/<[^>]+>/g, '')]);
  for (const preset of packNames) {
    const c = compileStyledSpeech(
      { ...src, pack: { preset }, pool: [{ key: 'pop.wav', duration: 0.2 }] },
      { ...plan, sounds: [['0.1', 0]] },
      style,
      'zhaojie-nongji-koubo'
    );
    assert.deepEqual(c.recipe.keep, original.keep);
    assert.deepEqual(plain(c.recipe), plain(original));
    assert.equal(c.sounds.length, 1);
    const { tracks } = await expand(c);
    assert.equal(renderGroups(tracks[1]).groups.length, 3);
  }
});
