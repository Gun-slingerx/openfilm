import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FramePipeline } from './frame-pipeline.mjs';
const tick = () => new Promise(resolve => setImmediate(resolve));

test('bounded FIFO overlaps production and writing without concurrent consumers or reordered frames', async () => {
  const seen = []; let release, active = 0, maximum = 0;
  const queue = new FramePipeline(async n => {
    maximum = Math.max(maximum, ++active);
    if (n === 0) await new Promise(resolve => { release = resolve; });
    seen.push(n); active--;
  });
  await queue.ready(); queue.push(0, 10);
  await queue.ready(); queue.push(1, 20);
  let ready = false; const waiting = queue.ready().then(() => { ready = true; });
  await tick(); assert.equal(ready, false); assert.equal(queue.peakFrames, 2); assert.equal(queue.peakBytes, 30);
  release(); await waiting; queue.push(2, 15); await queue.drain();
  assert.deepEqual(seen, [0, 1, 2]); assert.equal(maximum, 1); assert.equal(queue.bytes, 0);
});
test('consumer failure rejects admission/drain and skips queued frames', async () => {
  const boom = new Error('encoder failed'); const seen = [];
  const queue = new FramePipeline(async n => { seen.push(n); throw boom; });
  queue.push(0); queue.push(1);
  await assert.rejects(queue.drain(), /encoder failed/);
  await assert.rejects(queue.ready(), /encoder failed/);
  assert.deepEqual(seen, [0]); assert.equal(queue.bytes, 0);
});
test('abort skips queued frames and releases their references', async () => {
  const controller = new AbortController(); let release; const seen = [];
  const queue = new FramePipeline(async n => { seen.push(n); await new Promise(r => { release = r; }); }, { signal: controller.signal });
  queue.push(0, 1); queue.push(1, 1); await tick(); controller.abort(); release();
  await assert.rejects(queue.drain(), { name: 'AbortError' }); assert.deepEqual(seen, [0]); assert.equal(queue.bytes, 0);
});
test('serial mode and bounds', async () => {
  const seen = []; const queue = new FramePipeline(async n => { await tick(); seen.push(n); }, { capacity: 1 });
  for (let i = 0; i < 8; i++) { await queue.ready(); queue.push(i); }
  await queue.drain(); assert.equal(queue.peakFrames, 1); assert.equal(seen.length, 8);
  for (const capacity of [0, 4, 1.5, NaN]) assert.throws(() => new FramePipeline(() => {}, { capacity }));
});
