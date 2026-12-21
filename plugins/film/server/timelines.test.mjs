import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { createExports, projectFiles } from './exports.mjs';
import { ensureProxies, readyProxy } from 'openfilm/kernel/server/proxies';
import { filmHtml } from '../lib/film-doc.mjs';
import { retireEmptyTimeline, conversationTimeline, conversationIndex, selectTimeline, createTimeline, editTimeline, readTimeline, readTimelines, timelineRoot, timelineOwner, updateTimeline } from './timelines.mjs';
import { previewKey } from './preview-cache.mjs';
import { bringIn, importFile, makeFolder, listFiles, removeProjectMediaLink } from 'openfilm/kernel/server/files';
import { bringClip } from './saved-clips.mjs';

async function project(t, film = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'a', src: 'assets/a.mp4', time: [0, 2] }] }] }) {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-timelines-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'film.html'), filmHtml(film));
  return root;
}

test('legacy listing does not write or migrate any file', async (t) => {
  const root = await project(t);
  assert.equal((await readTimelines(root)).timelines[0].id, 'main');
  assert.deepEqual(await readdir(root), ['film.html']);
});

test('conversations own independent editable documents and remember their current timelines', async (t) => {
  const root = await project(t);
  const before = await readFile(join(root, 'film.html'));
  const old = (await createTimeline(root, {revision: 0, name: 'Existing'})).created.id;
  assert.equal(await conversationTimeline(root, old, 'first'), old);
  const [b, repeated] = await Promise.all([1, 2].map(() => conversationTimeline(root, old, 'second')));
  assert.equal(repeated, b);
  const index = await readTimelines(root);
  assert.deepEqual(conversationIndex(index, old).timelines.map(t => t.id), ['main', old]);
  assert.deepEqual(conversationIndex(index, b).timelines.map(t => t.id), [b]);
  assert.notEqual((await listFiles(await timelineRoot(root, b))).mediaScope, (await listFiles(root)).mediaScope, 'separate conversations do not share browsing state');
  const second = await readTimeline(root, b);
  assert.equal(second.value.tracks.flatMap(t => t.clips).length, 0);
  await editTimeline(root, b, second.rev, [{op: 'insert', clip: {id: 'second-only', src: '../../assets/b.mp4'}}]);
  await assert.rejects(selectTimeline(root, old, b), /No such timeline/);
  await assert.rejects(updateTimeline(root, b, {revision: index.revision, deleted: true}), /at least one/);
  await selectTimeline(root, old, 'main');
  assert.equal(await conversationTimeline(root, b, 'first'), 'main');
  assert.equal(await conversationTimeline(root, 'main', 'second'), b);
  assert.deepEqual(await readFile(join(root, 'film.html')), before);
});

test('independent edits cannot change the original document; stable internal scope', async (t) => {
  const root = await project(t);
  const before = await readFile(join(root, 'film.html'), 'utf8');
  const { created } = await createTimeline(root, { revision: 0, name: 'B' });
  const b = await readTimeline(root, created.id);
  assert.deepEqual(b.value.stage, { w: 1080, h: 1920 });
  await editTimeline(root, created.id, b.rev, [{ op: 'insert', clip: { src: '../../assets/b.mp4', id: 'b' } }]);
  assert.equal((await readTimeline(root, created.id)).value.tracks[0].clips[0].id, 'b');
  assert.equal(await readFile(join(root, 'film.html'), 'utf8'), before);
  assert.deepEqual(await timelineOwner(await timelineRoot(root, created.id)), { root, id: created.id });
});

test('duplicate shares media and copies mutable captions; duplicate of duplicate rebases correctly', async (t) => {
  const root = await project(t, { stage: { w: 1080, h: 1920 }, tracks: [
    { clips: [{ id: 'a', src: 'assets/a.mp4', time: [0, 2] }] },
    { clips: [], captions: { src: 'captions/a.vtt' } },
  ] });
  await mkdir(join(root, 'captions'));
  await writeFile(join(root, 'captions/a.vtt'), 'WEBVTT\n\n00:00.000 --> 00:01.000\nHello\n');
  const first = await createTimeline(root, { revision: 0, name: 'B', from: 'main' });
  const second = await createTimeline(root, { revision: 1, name: 'C', from: first.created.id });
  const c = await readTimeline(root, second.created.id);
  assert.equal(c.value.tracks[0].clips[0].src, '../../assets/a.mp4');
  const cap = join(await timelineRoot(root, second.created.id), c.value.tracks[1].captions.src);
  await writeFile(cap, 'changed');
  assert.match(await readFile(join(root, 'captions/a.vtt'), 'utf8'), /Hello/);
  assert.equal((await readTimeline(root, first.created.id)).value.stage.w, 1080);
});

test('stale concurrent creates cannot lose a timeline', async (t) => {
  const root = await project(t);
  const results = await Promise.allSettled(['A', 'B'].map((name) => createTimeline(root, { revision: 0, name })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await readTimelines(root)).timelines.length, 2);
});

test('delete stops delayed edits, supports restore and never deletes source media', async (t) => {
  const root = await project(t);
  await assert.rejects(updateTimeline(root, 'main', { revision: 0, deleted: true }), /at least one/);
  const made = await createTimeline(root, { revision: 0, name: 'B', from: 'main' });
  const read = await readTimeline(root, made.created.id);
  await updateTimeline(root, made.created.id, { revision: 1, deleted: true });
  await assert.rejects(editTimeline(root, made.created.id, read.rev, []), /No such timeline/);
  await updateTimeline(root, made.created.id, { revision: 2, deleted: false });
  assert.equal((await readTimeline(root, made.created.id)).rev, read.rev);
  assert.ok(await readFile(join(root, 'film.html')));
});

test('invalid identifiers and corrupted metadata are refused, never reset silently', async (t) => {
  const root = await project(t);
  await assert.rejects(timelineRoot(root, '../outside'), /Invalid timeline/);
  await mkdir(join(root, '.openfilm'));
  await writeFile(join(root, '.openfilm/timelines.json'), '{broken');
  await assert.rejects(createTimeline(root, { revision: 0, name: 'B' }), /cannot be read/);
  assert.equal(await readFile(join(root, '.openfilm/timelines.json'), 'utf8'), '{broken');
});

test('symlinked storage cannot redirect writes outside a project', async (t) => {
  const root = await project(t);
  const outside = await mkdtemp(join(tmpdir(), 'openfilm-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, join(root, 'timelines'));
  await assert.rejects(createTimeline(root, { revision: 0, name: 'B' }), /symbolic link/);
  assert.deepEqual(await readdir(outside), []);
});

test('shared media are listed and pasted by reference, including media imported in a timeline', async (t) => {
  const root = await project(t);
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets/a.mp4'), 'source');
  const { created } = await createTimeline(root, { revision: 0, name: 'B', from: 'main' });
  const child = await timelineRoot(root, created.id);
  await mkdir(join(child, 'assets'));
  await writeFile(join(child, 'assets/b.mp4'), 'another source');
  const parentListing = await listFiles(root), childListing = await listFiles(child);
  assert.equal(childListing.mediaScope, parentListing.mediaScope, 'same conversation has stable browsing scope');
  assert.equal(childListing.mediaRoot, '../../assets');
  assert.equal(childListing.mediaBase, `timelines/${created.id}`);
  assert.ok((await listFiles(child)).files.some((f) => f.path === '../../assets/a.mp4'));
  assert.ok((await listFiles(root)).files.some((f) => f.path === `timelines/${created.id}/assets/b.mp4`));
  const pasted = await bringClip(child, root, { src: 'assets/a.mp4' }, 'Main');
  assert.equal(pasted.clip.src, '../../assets/a.mp4');
  assert.ok(!(await readdir(child)).includes('pasted'));
});

test('another timeline edit preserves preview cache while shared source changes invalidate it', async (t) => {
  const root = await project(t);
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets/a.mp4'), 'source');
  const b = (await createTimeline(root, { revision: 0, name: 'B', from: 'main' })).created.id;
  const c = (await createTimeline(root, { revision: 1, name: 'C', from: 'main' })).created.id;
  const child = await timelineRoot(root, b);
  const before = previewKey(child, 0, 1, 30, 540);
  const target = await readTimeline(root, c);
  await editTimeline(root, c, target.rev, [{ op: 'set', clip: 'a', field: 'at', value: 1 }]);
  assert.equal(previewKey(child, 0, 1, 30, 540), before);
  await writeFile(join(root, 'assets/a.mp4'), 'source changed');
  assert.notEqual(previewKey(child, 0, 1, 30, 540), before);
});


test('a nested timeline exports shared sources and freezes its own queued revision', { timeout: 60_000 }, async (t) => {
  const root = await project(t, { stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'red', src: 'red.html', time: [0, 0.3] }] }] });
  await writeFile(join(root, 'red.html'), '<body style="background:red"><script>window.film={duration:1,frame(){}}</script>');
  const id = (await createTimeline(root, { revision: 0, name: 'Export', from: 'main' })).created.id;
  const child = await timelineRoot(root, id);
  const previous = process.env.OPENFILM_EXPORTS;
  process.env.OPENFILM_EXPORTS = join(root, 'out');
  const queue = createExports();
  t.after(async () => { await queue.stopAll(); if (previous === undefined) delete process.env.OPENFILM_EXPORTS; else process.env.OPENFILM_EXPORTS = previous; });
  const film = await readTimeline(root, id);
  const [job] = queue.startAll({ id: 'child', path: child, name: 'Timeline export' }, { filmRev: film.rev, jobs: [{ kind: 'video', fps: 10, hardware: false }] });
  await editTimeline(root, id, film.rev, [{ op: 'remove', clip: 'red' }]);
  let done;
  for (const end = Date.now() + 45_000; Date.now() < end;) {
    done = queue.list('child').find((entry) => entry.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(done.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(done.status, 'done', done.error);
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', done.out, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.ok(pixels[0] > 230 && pixels[1] < 30 && pixels[2] < 30, 'queued child still exports the red source');
});

test('parent and timeline reuse the same video proxy instead of encoding twice', { timeout: 45_000 }, async (t) => {
  const root = await project(t);
  await mkdir(join(root, 'assets'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=2560x1440:rate=10:duration=0.3', '-pix_fmt', 'yuv420p', join(root, 'assets/a.mp4')]);
  const id = (await createTimeline(root, { revision: 0, name: 'B', from: 'main' })).created.id;
  const child = await timelineRoot(root, id);
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    const states = await ensureProxies(root, ['assets/a.mp4'], 540);
    if (states['assets/a.mp4']?.state === 'ready') break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const original = readyProxy(root, 'assets/a.mp4', 540);
  assert.ok(original);
  assert.equal(readyProxy(child, '../../assets/a.mp4', 540), original);
  const states = await ensureProxies(child, ['../../assets/a.mp4'], 540);
  assert.equal(states['../../assets/a.mp4'].state, 'ready');
});


test('project bundles retain timeline settings and recovery index but exclude derived caches', async (t) => {
  const root = await project(t);
  const id = (await createTimeline(root, { revision: 0, name: 'B', from: 'main' })).created.id;
  const child = await timelineRoot(root, id);
  await mkdir(join(child, '.openfilm/cache'), { recursive: true });
  await writeFile(join(child, '.openfilm/cache/large.mp4'), 'rebuildable');
  await writeFile(join(child, '.openfilm/settings.json'), '{"fps":25}');
  const files = (await projectFiles(root, [])).map((file) => file.name);
  assert.ok(files.includes('.openfilm/timelines.json'));
  assert.ok(files.includes(`timelines/${id}/.openfilm/settings.json`));
  assert.ok(!files.some((name) => name.includes('/cache/')));
});

test('shared links are removed by entry, and timeline use or another conversation prevents removal', async t => {
  const root = await project(t);
  const source = join(root, 'source.mp4');
  await mkdir(join(root, 'assets'));
  await writeFile(source, 'original');
  await symlink(source, join(root, 'assets/a.mp4'));
  await symlink(source, join(root, 'assets/alias.mp4'));
  const { created } = await createTimeline(root, { revision: 0, name: '当前剪辑' });
  await conversationTimeline(root, created.id, 'first');
  const current = await timelineRoot(root, created.id);
  const other = await timelineRoot(root, await conversationTimeline(root, created.id, 'second'));
  await assert.rejects(removeProjectMediaLink(other, '../../assets/alias.mp4'), /不属于当前对话/);
  await assert.rejects(removeProjectMediaLink(current, '../../assets/a.mp4'), /时间线 01/);
  await removeProjectMediaLink(current, '../../assets/alias.mp4');
  assert.equal(await readFile(source, 'utf8'), 'original');
  assert.equal(await readFile(join(root, 'assets/a.mp4'), 'utf8'), 'original');
  assert.ok(!(await listFiles(current)).files.some(f => f.path.endsWith('/alias.mp4')));
});


test('sibling timeline imports into the shared pool with caller-relative results', async (t) => {
  const root = await project(t);
  const { created } = await createTimeline(root, { revision: 0, name: 'B' });
  const child = await timelineRoot(root, created.id);
  const pool = (await listFiles(child)).mediaRoot;
  assert.equal(pool, '../../assets');
  const folder = await makeFolder(child, `${pool}/New`);
  const source = join(root, 'picked.mp4');
  await writeFile(source, 'video bytes');
  assert.deepEqual(await bringIn(child, folder, [source], 'copy'), [`${pool}/New/picked.mp4`]);
  const upload = await importFile(child, `${folder}/upload.mp4`, Readable.from(['upload bytes']));
  assert.equal(upload.path, `${pool}/New/upload.mp4`);
  assert.equal((await importFile(child, `${folder}/upload.mp4`, Readable.from(['upload bytes']))).reused, true);
  await mkdir(join(root, 'picked-folder'));
  await writeFile(join(root, 'picked-folder', 'inside.mp4'), 'nested video');
  assert.deepEqual(await bringIn(child, pool, [join(root, 'picked-folder')], 'copy'), [`${pool}/picked-folder`]);
  assert.equal(await readFile(join(root, 'assets/New/picked.mp4'), 'utf8'), 'video bytes');
  assert.equal(await readFile(join(root, 'assets/picked-folder/inside.mp4'), 'utf8'), 'nested video');
  assert.ok((await listFiles(child)).files.some(f => f.path === upload.path));
});

test('shared imports reject another conversation, private folders and linked destinations', async (t) => {
  const root = await project(t);
  const { created } = await createTimeline(root, { revision: 0, name: 'B' });
  await conversationTimeline(root, created.id, 'first');
  const otherId = await conversationTimeline(root, created.id, 'second');
  const child = await timelineRoot(root, created.id);
  const other = await timelineRoot(root, otherId);
  const foreign = relative(child, join(other, 'assets')).split('\\').join('/');
  await mkdir(join(root, 'assets'), { recursive: true });
  await symlink(other, join(root, 'assets/linked'), 'dir');
  for (const path of [foreign, '../../.openfilm/private', '../../assets/linked']) {
    await assert.rejects(bringIn(child, path, [], 'copy'));
    await assert.rejects(importFile(child, `${path}/bad.mp4`, Readable.from(['bad'])));
    await assert.rejects(makeFolder(child, `${path}/bad-folder`));
  }
  await assert.rejects(bringIn(child, 'assets/../private', [], 'copy'));
});

test('retiring a blank conversation releases its index slot and keeps a recovery copy', async t => {
  const root = await project(t);
  const before = await readFile(join(root, 'film.html'));
  await conversationTimeline(root, 'main', 'edited');
  const id = await conversationTimeline(root, 'main', 'blank');
  const doc = await readFile(join(root, 'timelines', id, 'film.html'));
  assert.deepEqual(await retireEmptyTimeline(root, 'blank'), { protected: false });
  assert.deepEqual((await readTimelines(root)).timelines.map(row => row.id), ['main']);
  const recovery = join(root, '.openfilm/retired-timelines');
  assert.deepEqual(await readFile(join(recovery, (await readdir(recovery))[0], 'film.html')), doc);
  assert.equal((await retireEmptyTimeline(root, 'edited')).protected, true);
  assert.deepEqual(await readFile(join(root, 'film.html')), before);
});

test('assets, past edits and symlinks protect visually blank timelines', async t => {
  const root = await project(t);
  await conversationTimeline(root, 'main', 'initial');
  for (const [i, path] of ['assets/video.mp4', '.openfilm/history/objects/id', 'link'].entries()) {
    const name = 'protect' + i;
    const id = await conversationTimeline(root, 'main', name);
    const dir = await timelineRoot(root, id);
    if (path === 'link') await symlink(join(root, 'film.html'), join(dir, path));
    else {
      await mkdir(join(dir, path, '..'), { recursive: true });
      await writeFile(join(dir, path), 'keep');
    }
    const before = await readTimelines(root);
    assert.equal((await retireEmptyTimeline(root, name)).protected, true);
    assert.deepEqual(await readTimelines(root), before);
  }
});
