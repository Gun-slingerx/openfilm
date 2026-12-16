import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { editPlan, analyzeMedia } from './edit-plan.mjs';
import { readProjectFilm } from './film.mjs';
import { captionChecks, resolveTracks, syncChecks } from './edit-checks.mjs';
import { gaps, guardPlan } from './media-analysis.mjs';

const clip = { id: 'camera', src: 'camera.mp4' };
const rows = [{ clips: [clip] }];
const jsonLines = (r) => r.lines.filter((s) => s.startsWith('{"')).map(JSON.parse);
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'cutflow-guard-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = (n) => join(root, n);
  await mkdir(file('.openfilm'));
  await writeFile(file('film.html'), filmHtml({ tracks: rows }));
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=160x96:duration=6',
    '-f',
    'lavfi',
    '-i',
    'sine=duration=6',
    '-pix_fmt',
    'yuv420p',
    file(clip.src),
  ]);
  const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n介绍产品\n\n00:00:05.000 --> 00:00:06.000\n展示完毕\n';
  await writeFile(file('camera.vtt'), vtt);
  const ctx = { cwd: root, project: root };
  const run = async (plan) =>
    editPlan({ plan }, ctx, async (_root, _rev, _ranges, _assets, verify, mix) => {
      assert.equal(mix, !plan.tracks.every((edit) => edit.patchCues));
      assert.equal(verify, true);
      return ['verified'];
    });
  const read = async () => jsonLines(await analyzeMedia({}, ctx));
  return { root, file, read, run, vtt };
}

test('gaps retain head, tail and product demonstration between overlapping speech', () => {
  assert.deepEqual(
    gaps(
      [
        { start: 3, end: 4 },
        { start: 1, end: 2 },
        { start: 1.5, end: 2.1 },
      ],
      6
    ),
    [
      [0, 1],
      [2.1, 3],
      [4, 6],
    ]
  );
  assert.deepEqual(gaps([], 5), [[0, 5]]);
});
test('role resolution fails on ambiguity and preserves input indexes', () => {
  assert.throws(() => resolveTracks({ tracks: [{ role: 'main' }] }, [...rows, ...rows]), /explicit/);
  assert.deepEqual(
    resolveTracks(
      {
        tracks: [
          { role: 'main', keep: [] },
          { role: 'speech', cues: [] },
        ],
      },
      rows
    ).tracks.map((r) => r.index),
    [0, undefined]
  );
});
test('original sound cannot be disabled or protected clip replaced silently', () => {
  const film = { value: { tracks: rows } };
  const report = { token: 't', guards: [{ id: 'g0', index: 0, clip: 'camera', start: 1, end: 2, reason: 'sound' }] };
  for (const change of [{ volume: 0 }, { disabled: true }, { src: 'other.mp4' }, { time: [1.1, 3] }]) {
    assert.throws(
      () => guardPlan(film, { analysis: 't', tracks: [{ index: 0, clips: [{ ...clip, ...change }] }] }, report),
      /Protected/
    );
  }
  const plan = {
    analysis: 't',
    tracks: [{ index: 0, keep: [['camera', 0, 1]] }],
    reviewed: [{ id: 'g0', reason: 'reviewed empty waiting interval' }],
  };
  assert.doesNotThrow(() => guardPlan(film, plan, report));
  report.guards[0].reason = 'untranscribed';
  assert.throws(() => guardPlan(film, plan, report), /transcribe/);
});
test('detached source audio with drifting offsets fails sync check', () => {
  const before = { tracks: [...rows, { clips: [{ ...clip, id: 'sound', sound: true }] }] },
    after = structuredClone(before),
    errors = [];
  syncChecks(before, after, errors);
  assert.equal(errors.length, 0);
  after.tracks[1].clips[0].at = 0.5;
  syncChecks(before, after, errors);
  assert.match(errors[0], /out of sync/);
});
test('offscreen caption regions are flagged for targeted review', () => {
  const warnings = [],
    risks = [];
  captionChecks(
    { regions: ['id:p\nwidth:80%\nviewportanchor:95%,90%'], cues: [{ settings: 'region:p', start: 3 }] },
    warnings,
    risks
  );
  assert.deepEqual(risks, [3]);
});
test('cached analysis, protected edit, one submit, stale replay and targeted caption patch', async (t) => {
  const { file, root, read, run } = await setup(t);
  const [a, s, protectedData] = await read();
  assert.equal(s.speech[0][2], '介绍产品');
  assert.ok(s.hasAudio);
  assert.ok(protectedData.guards.some((g) => g.start === 1 && g.end === 5));
  const sheet = file(s.sheets[0].file);
  const stamp = (await stat(sheet)).mtimeMs;
  assert.equal((await read())[0].analysis, a.analysis);
  assert.equal((await stat(sheet)).mtimeMs, stamp);
  const { base, analysis } = a;
  const plan = {
    base,
    analysis,
    tracks: [
      {
        role: 'main',
        keep: [
          ['camera', 0, 1],
          ['camera', 5, 6],
        ],
      },
    ],
  };
  const original = await readFile(file('film.html'), 'utf8');
  assert.match((await run(plan)).lines[0], /Protected/);
  assert.equal(await readFile(file('film.html'), 'utf8'), original);
  plan.tracks[0].keep = [
    ['camera', 0, 3],
    ['camera', 3, 5.95],
  ];
  plan.tracks.push({
    role: 'speech',
    cues: [
      [0, 1, '一'],
      [4, 5, '二'],
    ],
  });
  const applied = await run(plan);
  assert.equal(applied.lines.at(-1), 'verified', applied.lines.join('\n'));
  assert.match((await run(plan)).lines[0], /Stale/);
  const now = jsonLines(applied)[0];
  const fixed = await run({
    base: now.base,
    analysis: now.analysis,
    tracks: [{ role: 'speech', patchCues: [[1, 4, 5, '修正']] }],
  });
  assert.equal(fixed.lines.at(-1), 'verified', fixed.lines.join('\n'));
  const film = await readProjectFilm(root);
  const vtt = await readFile(file(film.value.tracks[0].captions.src), 'utf8');
  assert.match(vtt, /一/);
  assert.match(vtt, /修正/);
  assert.equal(film.value.tracks[1].clips.length, 2);
});
test('transcript changes invalidate the analysis even when film has not changed', async (t) => {
  const { file, read, run, vtt } = await setup(t);
  const [{ base, analysis }] = await read();
  await writeFile(file('camera.vtt'), vtt.replace('产品', '机器'));
  assert.match((await run({ base, analysis, tracks: [{ role: 'main', keep: [['camera', 0, 6]] }] })).lines[0], /stale analysis/);
});
