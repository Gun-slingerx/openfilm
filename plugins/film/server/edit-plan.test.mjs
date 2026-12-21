import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { readProjectFilm } from './film.mjs';
import { baseFor, editPlan, windows } from './edit-plan.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'cutflow-plan-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = (src) => join(root, src);
  await mkdir(file('captions'));
  await writeFile(file('captions/old.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000 region:main\n原字幕\n');
  const src = 'a.mp4';
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=6', file(src)]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=0.5', file('pop.wav')]);
  const value = {
    tracks: [
      { clips: [], captions: { src: 'captions/old.vtt' } },
      { clips: [{ id: 'a', src, volume: 0.7 }] },
      { locked: true, clips: [{ id: 'locked', src: 'pop.wav', at: 0.1 }] },
    ],
  };
  await writeFile(file('film.html'), filmHtml(value));
  const film = await readProjectFilm(root);
  const plan = {
    base: await baseFor(root, film),
    tracks: [
      {
        index: 1,
        keep: [
          ['a', 1, 2],
          ['a', 3, 5],
        ],
      },
      { index: 0, cues: [[0, 1, '<c.hot>新字幕</c>']], styles: ['::cue(.hot){color:yellow}'] },
      { clips: [{ src: 'pop.wav', at: 1 }] },
    ],
    checks: [1, 1.2],
  };
  const apply = (input, draw = async () => []) => editPlan(input, { cwd: root, project: root }, draw);
  return { root, file, film, plan, apply };
}

test('one plan keeps source trims and clip properties, replaces editable captions and adds sound once', async (t) => {
  const { root, file, film, plan, apply } = await fixture(t);
  const result = await apply({ plan }, async (_, rev, ranges) => {
    assert.deepEqual(ranges, [[0.55, 1.65]]);
    return ['sheet'];
  });
  assert.equal(result.lines.at(-1), 'sheet', result.lines.join('\n'));
  const { value } = await readProjectFilm(root);
  assert.deepEqual(
    value.tracks[1].clips.map((c) => [c.time, c.at ?? 0, c.volume]),
    [
      [[1, 2], 0, 0.7],
      [[3, 5], 1, 0.7],
    ]
  );
  assert.deepEqual(value.tracks[2], film.value.tracks[2]);
  assert.equal(value.tracks[3].clips[0].at, 1);
  assert.match(await readFile(file(value.tracks[0].captions.src), 'utf8'), /color:yellow[\s\S]*region:main\n<c.hot>新字幕/);
  assert.match(await readFile(file('captions/old.vtt'), 'utf8'), /原字幕/);
  assert.equal((await apply({ plan })).ok, false);
});

test('reject invalid and missing media, cue timing and sound outside picture before any write', async (t) => {
  const { file, film, plan, apply } = await fixture(t);
  plan.tracks[0].keep[1][2] = 7;
  plan.tracks[1].cues[0][1] = 12;
  plan.tracks[2].clips.push({ src: 'missing.wav', at: 2 }, { src: 'pop.wav', at: 9 });
  const result = await apply({ plan });
  assert.equal(result.ok, false);
  for (const text of ['invalid source range', 'invalid timing', 'missing.wav', 'Audio extends'])
    assert.ok(result.lines.join('\n').includes(text), result.lines.join('\n'));
  assert.equal(await readFile(file('film.html'), 'utf8'), film.text);
  assert.deepEqual(await readdir(file('captions')), ['old.vtt']);
});

test('locked rows and concurrent subtitle edits block the entire plan', async (t) => {
  const { file, film, plan, apply } = await fixture(t);
  plan.tracks.push({ index: 2, clips: [{ src: 'a.mp4' }] });
  assert.match((await apply({ plan })).lines.join(' '), /locked/);
  plan.tracks.pop();
  await writeFile(file('captions/old.vtt'), 'WEBVTT\n');
  assert.match((await apply({ plan })).lines.join(' '), /Stale/);
  assert.equal(await readFile(file('film.html'), 'utf8'), film.text);
});

test('preview failure never asks to reapply, targeted review does not write', async (t) => {
  const { root, plan, apply } = await fixture(t);
  const result = await apply({ plan }, async () => {
    throw Error('failed');
  });
  assert.match(result.lines.join(' '), /Applied.*retry only --review/);
  const rev = (await readProjectFilm(root)).rev;
  const review = await apply({ review: [2] }, async (_, r, ranges) => [JSON.stringify(ranges)]);
  assert.equal(review.lines.at(-1), '[[1.55,2.45]]');
  assert.equal((await readProjectFilm(root)).rev, rev);
});

test('nearby checkpoints merge and clip to picture boundaries', () => {
  assert.deepEqual(windows([9.9, 1.2, 0, 0.6], 10), [
    [0, 1.65],
    [9.45, 10],
  ]);
});

test('a plan belongs to its own timeline even when two films are byte-identical', async (t) => {
  const a = await fixture(t),
    b = await fixture(t);
  assert.equal(a.film.rev, b.film.rev);
  assert.match((await b.apply({ plan: a.plan })).lines.join(' '), /Stale/);
  assert.equal(await readFile(b.file('film.html'), 'utf8'), b.film.text);
});

test('the revision read by the agent is invalid after a manual edit', async (t) => {
  const { apply, plan, film, file } = await fixture(t);
  const changed = film.text.replace('0.7', '0.4');
  await writeFile(file('film.html'), changed);
  assert.match((await apply({ plan })).lines.join(' '), /Stale/);
  assert.equal(await readFile(file('film.html'), 'utf8'), changed);
});

test('one plan mixes groups and plain cues, then patches only one group by stable id', async (t) => {
  const { file, root, apply, plan } = await fixture(t);
  const elements = [{ role: 'number', text: '12', at: 0 }, { role: 'unit', text: '吨', at: 0.5 }];
  const spec = { preset: 'number_emphasis', elements };
  const row = { index: 0, cues: [[0, 1, '12吨'], [1, 2, '<c.hot>普通</c>']], groups: [{ cueIndex: 0, ...spec }] };
  const send = async (edit) => {
    const base = await baseFor(root, await readProjectFilm(root));
    return apply({ plan: { ...plan, base, tracks: [edit], checks: [0.6] } });
  };
  const body = async () => readFile(file((await readProjectFilm(root)).value.tracks[0].captions.src), 'utf8');
  assert.notEqual((await send(row)).ok, false);
  const first = await body();
  assert.match(first, /NOTE cutflow-group-v1/);
  assert.equal((await send({ index: 0, patchCues: [[0, 0, 0.3, '12吨']] })).ok, false);
  assert.equal(await body(), first);
  assert.notEqual((await send({ role: 'speech', patchGroups: [{ id: 'c1', ...spec, gap: 15 }] })).ok, false);
  assert.equal(await body(), first.replace('"gap":6', '"gap":15'));
  assert.notEqual((await send({ index: 0, cues: row.cues })).ok, false);
  assert.doesNotMatch(await body(), /cutflow-group/);
});

test('speech autoGroups protects existing groups, is idempotent and leaves media untouched', async (t) => {
  const { root, file, film, plan, apply } = await fixture(t);
  const autoGroups = { profile: 'zhugo-nongji-koubo' };
  plan.tracks = [{ role: 'speech', cues: [[0, 2, '新款的2204-6W']], autoGroups }];
  const result = await apply({ plan });
  assert.match(result.lines.join('\n'), /"preset":"model_number"/);
  const current = await readProjectFilm(root);
  assert.deepEqual(current.value.tracks.slice(1), film.value.tracks.slice(1));
  const base = await baseFor(root, current);
  assert.equal((await apply({ plan: { ...plan, base } })).ok, false);
  const files = await readdir(file('captions'));
  const again = await apply({ plan: { base, tracks: [{ index: 0, autoGroups }] } });
  assert.match(again.lines.join('\n'), /Unchanged/);
  assert.deepEqual(await readdir(file('captions')), files);
  assert.equal((await readProjectFilm(root)).rev, current.rev);
});

test('fast plan accepts an AI semantic choice and rejects altered words before commit', async (t) => {
  const { apply, root, film } = await fixture(t);
  const report = await apply({ analyzeOnly: true });
  const { base, analysis } = JSON.parse(report.lines[1]);
  const pick = { cueIndex: 0, preset: 'comparison', parts: ['手动', '液压'], side: 'left' };
  const plan = {
    base, analysis,
    tracks: [{ role: 'speech', cues: [[0, 2, '机械液压']], autoGroups: { profile: 'speech', picks: [pick] } }],
  };
  assert.match((await apply({ plan })).lines.join('\n'), /original text/);
  assert.equal((await readProjectFilm(root)).rev, film.rev);
  pick.parts[0] = '机械';
  assert.match((await apply({ plan })).lines.join('\n'), /"preset":"comparison","timing":"sentence"/);
});

test('sound ownership is recorded on apply only, within the target', async (t) => {
  const { originalMedia, timelineListing } = await import('openfilm/kernel/server/timeline-media');
  const { root, file, plan, apply } = await fixture(t);
  await mkdir(file('assets'));
  const sound = 'assets/custom.wav';
  await writeFile(file(sound), await readFile(file('pop.wav')));
  plan.tracks[2].role = 'new-sfx';
  plan.tracks[2].clips[0].src = sound;
  const check = await apply({ plan: { ...plan, validateOnly: true } });
  assert.notEqual(check.ok, false, check.lines.join('\n'));
  assert.ok((await originalMedia(root)).sources.has(sound));
  const result = await apply({ plan });
  assert.notEqual(result.ok, false, result.lines.join('\n'));
  assert.equal((await timelineListing(root)).timelineMedia.roles[sound], 'related');
  assert.ok(!(await originalMedia(root)).sources.has(sound));
});

test('title overlays stay above footage and cannot artificially extend the edit', async (t) => {
  const { root, file, plan, apply } = await fixture(t);
  await writeFile(file('title.html'), '<div>标题</div>');
  const before = await readFile(file('film.html'), 'utf8');
  plan.titles = [{ src: 'title.html', at: 2, time: [0, 2] }];
  const invalid = await apply({ plan });
  assert.equal(invalid.ok, false);
  assert.equal(await readFile(file('film.html'), 'utf8'), before);
  plan.titles[0].at = 0;
  const result = await apply({ plan });
  assert.notEqual(result.ok, false, result.lines.join('\n'));
  const { value } = await readProjectFilm(root);
  assert.equal(value.tracks[1].clips[0].src, 'title.html');
  assert.equal(value.tracks[2].clips[0].src, 'a.mp4');
});
