import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestDocumentRequest } from '../src/lib/latest-document-request.ts';
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
test('rapid clicks skip intermediate documents, abort old preview waits, and only unlock the latest', async () => {
  const q = latestDocumentRequest(); const gate = deferred(); const calls: string[] = [];
  const a = q.run(async (_, signal) => { calls.push('A'); signal.addEventListener('abort', () => calls.push('abort A')); await gate.promise; }, () => calls.push('ready A'), assert.fail);
  await Promise.resolve();
  const b = q.run(async () => { calls.push('B'); }, () => calls.push('ready B'), assert.fail);
  const c = q.run(async () => { calls.push('C'); }, () => calls.push('ready C'), assert.fail);
  gate.resolve(); await Promise.all([a,b,c]);
  assert.deepEqual(calls, ['A','abort A','C','ready C']);
});
test('a failed save stays failed and does not poison a later retry', async () => {
  const q = latestDocumentRequest(); const seen: string[] = [];
  await q.run(async () => { throw Error('save failed'); }, () => seen.push('wrong unlock'), e => seen.push(e.message));
  await q.run(async () => {}, () => seen.push('retry ready'), assert.fail);
  assert.deepEqual(seen, ['save failed','retry ready']);
});
test('unmount prevents old completion from unlocking a new workspace', async () => {
  const q = latestDocumentRequest(); const gate = deferred(); let ready = false;
  const work = q.run(async () => gate.promise, () => { ready=true; }, assert.fail);
  await Promise.resolve(); q.dispose(); gate.resolve(); await work; assert.equal(ready,false);
});
