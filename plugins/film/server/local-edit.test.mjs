import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { inspectLocal, spliceLocal } from './local-edit.mjs';
import { readGroups, writeGroups } from '../lib/caption-groups.mjs';
import { readVtt, writeVtt } from 'openfilm/kernel/webvtt';

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'local-splice-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assets = { path: (s) => join(dir, s), inspect: async () => ({ duration: 6 }) };
  await writeFile(assets.path('camera.vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n恢复<00:00:02.000>这段\n');
  const vtt = readVtt(
    'WEBVTT\n\nc2\n00:00:01.280 --> 00:00:02.280\n这个产品\n\nc3\n00:00:02.500 --> 00:00:03.000\n好<00:00:02.800>用\n'
  );
  writeGroups(
    vtt,
    [
      {
        id: 'c2',
        preset: 'tag',
        x: 88,
        align: 'right',
        exit: 0.09,
        elements: [
          { role: 'tag', at: 1.28, text: '这个' },
          { role: 'text', at: 1.48, text: '产品' },
        ],
      },
    ],
    true
  );
  await writeFile(assets.path('sub.vtt'), writeVtt(vtt));
  const clips = [
    { id: 'a', src: 'camera.mp4', time: [0, 1] },
    { id: 'b', src: 'camera.mp4', at: 1, time: [3, 6] },
  ];
  const value = {
    tracks: [
      { clips },
      { clips: clips.map((c) => ({ ...c, id: c.id + '-audio', sound: true })) },
      { clips: [], captions: { src: 'sub.vtt' } },
      { clips: [{ id: 'effect', at: 1.25, src: 'tap.wav', volume: 0.3, time: [0, 0.2] }] },
    ],
  };
  const { gaps } = await inspectLocal(value, assets, 'rev');
  return { value, assets, op: { action: 'restore-range', gap: gaps[0].id }, vtt };
}
test('restoring a gap keeps old IDs, layout, inline word timing and linked sound', async (t) => {
  const { value, assets, op, vtt } = await setup(t);
  const { pending, counts } = await spliceLocal(value, assets, 'rev', op);
  assert.equal(counts.addedCues, 1);
  for (const row of value.tracks.slice(0, 2))
    assert.deepEqual(
      row.clips.map((c) => c.at ?? 0),
      [0, 1, 3]
    );
  assert.equal(value.tracks[3].clips[0].at, 3.25);
  const next = [...pending.values()][0];
  assert.deepEqual(next.notes, vtt.notes);
  assert.equal(readGroups(next).size, 1);
  assert.equal(next.cues[1].id, 'c2');
  assert.equal(next.cues[2].text, '好<00:00:04.800>用');
  assert.equal(await readFile(assets.path('sub.vtt'), 'utf8'), writeVtt(vtt));
});
test('stale gaps, ambiguous caption targets and crossing clips stop before commit', async (t) => {
  const { value, assets, op } = await setup(t);
  await assert.rejects(spliceLocal(value, assets, 'different', op), /gap/);
  value.tracks.push(structuredClone(value.tracks[2]));
  await assert.rejects(spliceLocal(value, assets, 'rev', op), /captions/);
  value.tracks[3].clips[0].at = 0.9;
  await assert.rejects(spliceLocal(value, assets, 'rev', { ...op, captions: 2 }), /crossing clip/);
});
test('insert at a cut, then remove the whole inserted interval', async (t) => {
  const { value, assets } = await setup(t);
  const { pending } = await spliceLocal(value, assets, 'rev', {
    action: 'insert-range',
    clip: 'b',
    at: 1,
    from: 1,
    to: 3,
  });
  for (const [src, vtt] of pending) {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(assets.path('captions'), { recursive: true });
    await writeFile(assets.path(src), writeVtt(vtt));
  }
  const { counts } = await spliceLocal(value, assets, 'next', { action: 'remove-range', at: 1, end: 3 });
  assert.equal(counts.removedClips, 2);
  assert.equal(counts.removedCues, 1);
  assert.equal(value.tracks[3].clips[0].at, 1.25);
});
