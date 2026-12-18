import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { timelineListing } from './timeline-media.mjs';
import { makeFolder, importFile } from './files.mjs';
import { Readable } from 'node:stream';

test('separate timeline import roots, shared lookup, managed captions and duplicate sounds', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cutflow-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'film.html'), '<html></html>');
  const id = 'tl-' + 'a'.repeat(32),
    child = join(root, 'timelines', id);
  for (const dir of ['.openfilm', 'assets', 'timelines/' + id + '/assets', 'timelines/' + id + '/captions'])
    await mkdir(join(root, dir), { recursive: true });
  await writeFile(
    join(root, '.openfilm', 'timelines.json'),
    JSON.stringify({ version: 1, timelines: [{ id: 'main' }, { id }] })
  );
  await writeFile(join(root, 'assets', 'old.mp4'), 'old');
  await makeFolder(child, 'assets/shots');
  await importFile(child, 'assets/shots/new.mp4', Readable.from(['demo']));
  for (const [name, data] of [
    ['sfx-1.mp3', '123'],
    ['sfx-2.mp3', '123'],
    ['sfx-3.mp3', '321'],
  ])
    await writeFile(join(child, 'assets', name), data);
  await writeFile(join(child, 'captions', 'real.vtt'), 'WEBVTT');
  await symlink(join(root, 'assets', 'old.mp4'), join(child, 'captions', 'link.vtt'));
  const record = await timelineListing(child);
  assert.ok(record.files.some((f) => f.path === '../../assets/old.mp4'));
  assert.ok(record.files.some((f) => f.path === 'assets/shots/new.mp4'));
  assert.deepEqual(await readdir(join(root, 'assets')), ['old.mp4']);
  assert.deepEqual(
    record.timelineMedia.captions.map((c) => c.path),
    ['captions/real.vtt']
  );
  const ids = record.timelineMedia.identities;
  assert.ok(ids['assets/sfx-1.mp3']);
  assert.equal(ids['assets/sfx-1.mp3'], ids['assets/sfx-2.mp3']);
  assert.notEqual(ids['assets/sfx-1.mp3'], ids['assets/sfx-3.mp3']);
  assert.deepEqual((await timelineListing(child)).timelineMedia, record.timelineMedia);
});
