import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTurnUsage } from './turn-usage.mjs';
import { readPreferences } from './chat-ipc.mjs';
const call = usage => ({ answer: { usage } });
test('whole-turn totals include cached input once, and never add reasoning twice', () => {
  const u = summarizeTurnUsage({ calls: [call({ input: 100, cacheRead: 200, cacheWrite: 50, output: 40, reasoning: 30 }), call({ input: 10, output: 5 })] });
  assert.deepEqual(u, { input: 360, cached: 200, output: 45, requests: 2, partial: false });
});
test('context occupancy is not billable request usage; missing data is not zero usage', () => {
  const u = summarizeTurnUsage({ events: [{ update: { sessionUpdate: 'usage_update', used: 90000 } }] });
  assert.equal(u.requests, 0);
});
test('incomplete/truncated calls are explicitly partial', () => {
  for (const log of [{ callsCut: true, calls: [call({ input: 1, output: 2 })] }, { calls: [call({ input: 1, output: 2 }), call(null)] }]) {
    const u = summarizeTurnUsage(log); assert.equal(u.partial, true);
  }
});
test('usage display is off by default', () => {
  assert.equal(readPreferences('/nonexistent/openfilm-test').tokenUsage, false);
});

test('IPC persists opt-in, isolates project access and returns only a compact summary', async t => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { registerChatIpc } = await import('./chat-ipc.mjs');
  const { writeModelLog } = await import('./chat-store.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-usage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(dir, 'project');
  mkdirSync(join(project, '.openfilm/logs'), { recursive: true });
  writeFileSync(join(project, '.openfilm/logs/local-fixture.jsonl'), JSON.stringify({ kind: 'prompt', t: 1 })+'\n'+JSON.stringify({ kind: 'done', t: 2 })+'\n');
  let recordDone;
  const recordReady = new Promise(resolve => { recordDone = resolve; });
  let waiting;
  const readStarted = new Promise(resolve => { waiting = resolve; });
  const handlers = new Map();
  registerChatIpc({ handle: (key, fn) => handlers.set(key, fn) }, { trusted: e => e === 'trusted', projects: async () => [project], dataDir: dir, waitForRecord: () => { waiting(); return recordReady; }, reveal() {}, trash: async () => {}, tell() {}, log() {}, turns: {} });
  const invoke = (name, data) => handlers.get(name)('trusted', data);
  await invoke('desktop:prefs:set', { tokenUsage: true });
  assert.equal(readPreferences(dir).tokenUsage, true);
  await invoke('desktop:prefs:set', { changes: false });
  assert.equal(readPreferences(dir).tokenUsage, true, 'other settings preserve opt-in');
  const read = invoke('desktop:chat:usage', { project, turnId: 'local:fixture' });
  await readStarted;
  writeModelLog(project, 'local:fixture', [{ ...call({ input: 10, output: 4 }), messages: [{ content: 'private prompt' }] }]);
  recordDone();
  const usage = await read;
  assert.equal(usage.input, 10); assert.equal(usage.output, 4);
  assert.ok(!JSON.stringify(usage).includes('private prompt'));
  // A retry of this ID finishes inside the 30-second usage cache window.
  writeModelLog(project, 'local:fixture', [call({ input: 2, output: 1 })], { merge: true });
  const resumed = await invoke('desktop:chat:usage', { project, turnId: 'local:fixture' });
  assert.equal(resumed.input, 12);
  assert.equal(resumed.requests, 2);
  await assert.rejects(invoke('desktop:chat:usage', { project: '/not-authorized', turnId: 'local:fixture' }), /not a project/);
  await assert.rejects(handlers.get('desktop:chat:usage')('untrusted', { project, turnId: 'local:fixture' }), /not the window/);
});

test('unknown interruptions, repeated recordings and later recovery of a partial attempt', () => {
  const events = [{ kind: 'prompt', t: 1 }, { kind: 'resume', t: 20 }];
  const request = (startedAt, usageId, incomplete = false) => ({
    startedAt, answer: { usageId, incomplete, usage: { input: 1, output: 2 } },
  });
  assert.equal(summarizeTurnUsage({ events, calls: [request(22, 'second')] }).partial, true);
  assert.equal(summarizeTurnUsage({ events, calls: [request(2, 'first', true), request(22, 'second')] }).partial, true);
  const calls = [request(2, 'first', true), request(2, 'first'), request(22, 'second'), request(22, 'third')];
  assert.deepEqual(summarizeTurnUsage({ events, calls }), { input: 3, output: 6, cached: 0, requests: 3, partial: false });
});
