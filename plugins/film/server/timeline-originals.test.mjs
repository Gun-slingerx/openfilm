import { moveFile } from '../../../packages/openfilm/studio/server/files.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { listOriginals, editPlan, analyzeMedia, prepareMedia } from './edit-plan.mjs';
import {
  originalMedia,
  reuseMedia,
  recordRoles,
  originalVideo,
  timelineListing,
} from 'openfilm/kernel/server/timeline-media';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'cutflow-originals-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = 'tl-' + 'a'.repeat(32);
  const second = join(root, 'timelines', id);
  for (const dir of [root, second]) {
    await mkdir(join(dir, 'assets'), { recursive: true });
    await mkdir(join(dir, '.openfilm'));
    await writeFile(join(dir, 'film.html'), filmHtml({ tracks: [] }));
  }
  await writeFile(
    join(root, '.openfilm/timelines.json'),
    JSON.stringify({ version: 1, timelines: [{ id: 'main' }, { id }] })
  );
  return { root, second };
}
const ctx = (cwd) => ({ cwd, project: cwd });
const discover = async (dir) => JSON.parse((await listOriginals({}, ctx(dir))).lines[0]).originals.sort();

test('target only, no sibling fallback, same name remains independent and manual choices win', async (t) => {
  const { root, second } = await fixture(t);
  await writeFile(join(root, 'assets/camera.mp4'), 'first');
  assert.deepEqual(await discover(second), []);
  assert.deepEqual(await readdir(join(second, '.openfilm')), []);
  await writeFile(join(second, 'assets/camera.mp4'), 'second');
  await recordRoles(second, ['assets/camera.mp4']);
  assert.deepEqual(await discover(second), []);
  assert.deepEqual(await discover(root), ['assets/camera.mp4']);
  await recordRoles(second, ['assets/camera.mp4'], 'original', true);
  await recordRoles(second, ['assets/camera.mp4']);
  assert.deepEqual(await discover(second), ['assets/camera.mp4']);
  assert.equal(await originalVideo(second, 'assets/camera.mp4'), true);
});
test('generation, library and custom assets excluded even when attached to a film', async (t) => {
  const { root } = await fixture(t);
  await mkdir(join(root, 'assets/related'));
  for (const name of ['demo.mp4', 'ref.mov', 'related/custom.mp4', 'caption.vtt', 'sfx-beep.mp3', '未用.mp4'])
    await writeFile(join(root, 'assets', name), 'not real media');
  await writeFile(
    join(root, '.openfilm/media-made.json'),
    JSON.stringify({ made: { abc: { path: 'assets/demo.mp4' } } })
  );
  await writeFile(
    join(root, '.openfilm/library-assets.json'),
    JSON.stringify({ bindings: [{ taken: { path: 'assets/ref.mov' } }] })
  );
  await writeFile(join(root, 'film.html'), filmHtml({ tracks: [{ clips: [{ id: 'demo', src: 'assets/demo.mp4' }] }] }));
  assert.deepEqual(await discover(root), ['assets/未用.mp4']);
  assert.equal(await originalVideo(root, 'assets/demo.mp4'), false);
  for (const run of [editPlan, analyzeMedia]) {
    const report = await run({}, ctx(root));
    assert.notEqual(report.ok, false, report.lines.join('\n'));
    assert.deepEqual(JSON.parse(report.lines.find((l) => l.startsWith('{') && l.includes('"originals"'))).originals, [
      'assets/未用.mp4',
    ]);
  }
  assert.equal(JSON.parse((await prepareMedia({}, ctx(root))).lines[0]).videos, 0);
});
test('shared raw clip requires active reference and ownership, excludes shared generated media', async (t) => {
  const { root, second } = await fixture(t);
  for (const name of ['main.mp4', 'output.mp4']) await writeFile(join(root, 'assets', name), 'fixture');
  await recordRoles(root, ['assets/output.mp4']);
  const { sources } = await originalMedia(second, [
    '../../assets/main.mp4',
    '../../assets/output.mp4',
    '../../../assets/main.mp4',
    'file:///other.mp4',
    'https://host/movie.mp4',
  ]);
  assert.deepEqual([...sources], ['../../assets/main.mp4']);
  assert.equal((await timelineListing(second)).timelineMedia.roles['../../assets/output.mp4'], 'related');
  const childPath = 'timelines/tl-' + 'a'.repeat(32) + '/assets/child.mp4';
  await writeFile(join(root, childPath), 'child');
  assert.ok((await originalMedia(root, [childPath])).sources.has(childPath));
  await recordRoles(second, ['assets/child.mp4']);
  assert.ok(!(await originalMedia(root, [childPath])).sources.has(childPath));
  assert.equal((await timelineListing(root)).timelineMedia.roles[childPath], 'related');
});

test('explicit reuse is scoped, reversible and does not copy or edit the source', async (t) => {
  const { root, second } = await fixture(t);
  const target = '../../assets/a.mp4';
  await writeFile(join(root, 'assets/a.mp4'), 'original');
  await writeFile(join(second, 'assets/a.mp4'), 'other');
  const before = await readFile(join(root, 'film.html'), 'utf8');
  await Promise.all([reuseMedia(second, target, true), reuseMedia(second, target, true)]);
  assert.deepEqual((await timelineListing(second)).timelineMedia.shared, [target]);
  assert.deepEqual(await discover(second), [target, 'assets/a.mp4']);
  assert.deepEqual(await readdir(join(second, 'assets')), ['a.mp4']);
  await reuseMedia(second, target, false);
  assert.deepEqual(await discover(second), ['assets/a.mp4']);
  assert.equal(await readFile(join(root, 'film.html'), 'utf8'), before);
  assert.equal(await readFile(join(root, 'assets/a.mp4'), 'utf8'), 'original');
  for (const path of ['assets/a.mp4', '../../assets/../assets/a.mp4', '../../assets/none.mp4', '../../../assets/a.mp4'])
    await assert.rejects(reuseMedia(second, path, true));
  await writeFile(
    join(root, '.openfilm/timelines.json'),
    JSON.stringify({
      version: 1,
      timelines: [
        { id: 'main', conversation: 'private' },
        { id: 'tl-' + 'a'.repeat(32), conversation: 'other' },
      ],
    })
  );
  await assert.rejects(reuseMedia(second, target, true));
});
test('folder and file moves carry inferred and manual roles, shared references and category hints', async (t) => {
  const { root, second } = await fixture(t);
  await mkdir(join(root, 'assets/music'));
  for (const f of ['take.wav', 'song.wav']) await writeFile(join(root, 'assets/music', f), 'demo');
  await recordRoles(root, ['assets/music/take.wav'], 'original', true);
  await reuseMedia(second, '../../assets/music/song.wav', true);
  await moveFile(root, 'assets/music', 'assets/new');
  assert.deepEqual(await discover(root), ['assets/new/take.wav']);
  await moveFile(root, 'assets/new/song.wav', 'assets/renamed.wav');
  const state = (await timelineListing(second)).timelineMedia;
  assert.deepEqual(state.shared, ['../../assets/renamed.wav']);
  assert.equal(state.roles[state.shared[0]], 'related');
  assert.equal(state.hints[state.shared[0]], 'assets/music/song.wav');
  assert.deepEqual(await discover(second), []);
  await assert.rejects(moveFile(root, 'assets/renamed.wav', 'assets/new/take.wav'));
  assert.equal((await timelineListing(root)).timelineMedia.roles['assets/renamed.wav'], 'related');
});
test('legacy generated media follows live fingerprint and opening a project is read-only', async (t) => {
  const { root } = await fixture(t);
  await writeFile(join(root, 'assets/renamed.mp4'), 'demo');
  await writeFile(join(root, 'assets/raw.mp4'), 'raw');
  await writeFile(
    join(root, '.openfilm/media-made.json'),
    JSON.stringify({ made: { fp1: { path: 'assets/output.mp4' } } })
  );
  await writeFile(
    join(root, '.openfilm/media.json'),
    JSON.stringify({
      version: 1,
      files: { 'assets/renamed.mp4': { fp: 'fp1' }, 'assets/raw.mp4': { fp: 'fp1', gone: true } },
    })
  );
  const before = await readdir(join(root, '.openfilm'));
  assert.deepEqual(await discover(root), ['assets/raw.mp4']);
  assert.equal((await timelineListing(root)).timelineMedia.roles['assets/renamed.mp4'], 'related');
  assert.deepEqual(await readdir(join(root, '.openfilm')), before);
});
test('moving generated footage does not mark a new upload at its previous path', async (t) => {
  const { root } = await fixture(t);
  await writeFile(join(root, 'assets/demo.mp4'), 'demo');
  await writeFile(
    join(root, '.openfilm/media-made.json'),
    JSON.stringify({ made: { abc: { path: 'assets/demo.mp4' } } })
  );
  await moveFile(root, 'assets/demo.mp4', 'assets/new.mp4');
  await writeFile(join(root, 'assets/demo.mp4'), 'fresh');
  assert.deepEqual(await discover(root), ['assets/demo.mp4']);
});

test('a renamed pinned video follows the new path on the receiving track without replacing same-name local clips', async (t) => {
  const { root, second } = await fixture(t);
  for (const dir of [root, second]) await writeFile(join(dir, 'assets/a.mp4'), 'media');
  await reuseMedia(second, '../../assets/a.mp4', true);
  await writeFile(
    join(second, 'film.html'),
    filmHtml({
      tracks: [
        {
          clips: [
            { id: 'linked', src: '../../assets/a.mp4' },
            { id: 'local', src: 'assets/a.mp4' },
          ],
        },
      ],
    })
  );
  await moveFile(root, 'assets/a.mp4', 'assets/b.mp4');
  const { readProjectFilm } = await import('./film.mjs');
  const film = await readProjectFilm(second);
  assert.deepEqual(
    film.value.tracks[0].clips.map((c) => c.src),
    ['../../assets/b.mp4', 'assets/a.mp4']
  );
});

test('unreadable manual role registry blocks a move before changing the media file', async (t) => {
  const { root } = await fixture(t);
  await writeFile(join(root, 'assets/a.mp4'), 'same');
  await writeFile(join(root, '.openfilm/timeline-roles.json'), '{');
  await assert.rejects(moveFile(root, 'assets/a.mp4', 'assets/b.mp4'));
  assert.equal(await readFile(join(root, 'assets/a.mp4'), 'utf8'), 'same');
  assert.deepEqual(await readdir(join(root, 'assets')), ['a.mp4']);
});
