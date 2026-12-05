import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatedReadCache } from './validated-read-cache.ts';
const fail = (r: Response) => Error(String(r.status));
const value = (name: string, tag = name) => new Response(JSON.stringify({ name, clips: [1] }), { headers: { etag: tag } });
test('revalidates every hit and isolates edits from the cached snapshot', async () => {
  const cache = validatedReadCache();
  const first = await cache.read<{ clips: number[] }>('A', async () => value('A'), fail);
  first.clips.push(2);
  const second = await cache.read<{ clips: number[] }>('A', async tag => { assert.equal(tag, 'A'); return new Response(null, { status: 304 }); }, fail);
  assert.deepEqual(second.clips, [1]);
});
test('external updates replace the snapshot; errors never return a stale document', async () => {
  const cache = validatedReadCache();
  await cache.read('A', async () => value('old'), fail);
  assert.deepEqual(await cache.read('A', async () => value('new'), fail), { name: 'new', clips: [1] });
  await assert.rejects(cache.read('A', async () => new Response('{"error":"gone"}', { status: 410 }), fail), /410/);
  await assert.rejects(cache.read('A', async () => { throw Error('offline'); }, fail), /offline/);
});
test('document keys, capacity and size bounds isolate and evict snapshots', async () => {
  const cache = validatedReadCache(2, 200);
  for (const key of ['A','B','C']) await cache.read(key, async () => value(key), fail);
  await cache.read('A', async tag => { assert.equal(tag, undefined); return value('A'); }, fail);
  await cache.read('large', async () => value('x'.repeat(200)), fail);
  await cache.read('large', async tag => { assert.equal(tag, undefined); return value('small'); }, fail);
});
test('a save invalidates in-flight reads without discarding revalidatable snapshots', async () => {
  const cache = validatedReadCache();
  await cache.read('A', async () => value('saved'), fail);
  let done!: (r: Response) => void;
  const old = cache.read('A', () => new Promise(r => { done = r; }), fail);
  cache.invalidate(); done(value('old')); await old;
  await cache.read('A', async tag => { assert.equal(tag, 'saved'); return value('saved-new'); }, fail);
});
test('late responses cannot overwrite newer cache entries for the same document', async () => {
  const cache = validatedReadCache();
  let done!: (r: Response) => void;
  const old = cache.read('A', () => new Promise(r => { done = r; }), fail);
  await cache.read('A', async () => value('new'), fail);
  done(value('old')); await old;
  await cache.read('A', async tag => { assert.equal(tag, 'new'); return new Response(null, { status: 304 }); }, fail);
});
test('older servers without ETag remain usable and are not cached', async () => {
  const cache = validatedReadCache();
  await cache.read('A', async () => new Response('{"name":"A"}'), fail);
  await cache.read('A', async tag => { assert.equal(tag, undefined); return value('A'); }, fail);
});
