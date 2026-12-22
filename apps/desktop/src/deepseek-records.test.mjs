import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zstdCompressSync } from 'node:zlib';
import { agentRecordCalls } from './agent-records.mjs';
import { summarizeTurnUsage } from './turn-usage.mjs';

test('DeepSeek accounts for one turn across concatenated journal frames', t => {
  const home = mkdtempSync(join(tmpdir(), 'of-deepseek-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const sessionId = 'deepseek-test-session';
  const folder = join(home, '.dsh', 'sessions', 'workspace', sessionId);
  mkdirSync(folder, { recursive: true });
  const event = (type, time, turn, extra = {}) => ({ type, time, data: { turn, ...extra } });
  const usage = (inputTokens, outputTokens, cacheReadTokens) => ({
    inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens: 0,
    totalTokens: inputTokens + outputTokens + cacheReadTokens,
  });
  const journal = [
    { type: 'session', version: 4, id: sessionId },
    event('turn/start', 100, 1),
    event('assistant/message', 110, 1, { step: 1, usage: usage(600, 50, 500) }),
    event('turn/end', 120, 1),
    event('turn/start', 200, 2),
    event('step/start', 201, 2, { step: 1 }),
    event('assistant/message', 210, 2, { step: 1, usage: usage(10, 5, 80), message: { content: ['private text'] } }),
    event('step/end', 211, 2, { step: 1 }),
    event('step/start', 212, 2, { step: 2 }),
    event('assistant/attempt', 213, 2, { step: 2, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: usage(4, 2, 10) } }] }),
    event('llm/retry', 213, 2, { step: 2 }),
    event('llm/retry-started', 213, 2, { step: 2 }),
    event('assistant/message', 213, 2, { step: 2, usage: usage(15, 7, 100) }),
    event('step/end', 214, 2, { step: 2 }),
    event('turn/end', 220, 2),
  ];
  writeFileSync(join(folder, 'session.v4.jsonl.zstd'), Buffer.concat(journal.map(row => zstdCompressSync(JSON.stringify(row) + '\n'))));
  const read = agentRecordCalls({ agent: 'deepseek', sessionId, home, from: 198, to: 222 });
  assert.deepEqual(summarizeTurnUsage(read), { input: 219, output: 14, cached: 190, requests: 3, partial: false });
  assert.doesNotMatch(JSON.stringify(read), /private text/);
  assert.equal(agentRecordCalls({ agent: 'deepseek', sessionId, home, from: 90, to: 222 }), null);
});

test('resuming a turn keeps the first usage, repeated workers and retries count each request once', async t => {
  const { keepAgentRecord } = await import('./local-agents-ipc.mjs');
  const { readLog, logsDir, writeModelLog } = await import('./chat-store.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'of-dsh-recovery-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const sessionId = 'test-dsh-resume';
  const turnId = 'local:recover';
  const folder = join(cwd, 'sessions', 'workspace', sessionId);
  mkdirSync(folder, { recursive: true });
  mkdirSync(logsDir(cwd), { recursive: true });
  const writeLines = (path, records) => writeFileSync(path, records.map(row => JSON.stringify(row)).join('\n') + '\n');
  const records = [{ type: 'session', id: sessionId, version: 4 }];
  const usage = { inputTokens: 8, cacheReadTokens: 17, outputTokens: 5, totalTokens: 30 };
  for (const turn of [1, 2]) {
    const event = (type, dt, extra = {}) => records.push({ type, time: turn * 100 + dt, data: { step: 1, turn, ...extra } });
    event('turn/start', 1);
    event('step/start', 2);
    event('assistant/attempt', 3);
    event('llm/retry', 3, { usage });
    event('llm/retry-started', 3);
    event('assistant/message', 3, { usage });
    event('step/end', 4, { usage });
    event('turn/end', 5);
  }
  writeLines(join(folder, 'session.v4.jsonl'), records);
  const eventFile = join(logsDir(cwd), 'local-recover.jsonl');
  writeLines(eventFile, [{ kind: 'prompt', t: 95 }, { kind: 'done', t: 110 }, { kind: 'resume', t: 195 }, { kind: 'done', t: 210 }]);
  const options = { agent: 'deepseek', cwd, turnId, sessionId, settleMs: 0, env: { DSH_HOME: cwd } };
  const direct = { stage: 'route', startedAt: 96, ms: 1, answer: { usage: { input: 10, output: 10 } } };
  writeModelLog(cwd, turnId, [direct], { merge: true });
  await keepAgentRecord({ ...options, from: 95, to: 110, prefixCalls: [direct] });
  assert.deepEqual(summarizeTurnUsage(readLog(cwd, turnId)), { input: 60, cached: 34, output: 20, requests: 3, partial: true });
  for (const from of [195, 194]) await keepAgentRecord({ ...options, from, to: 210 });
  const log = readLog(cwd, turnId);
  assert.equal(log.calls.length, 5);
  assert.deepEqual(summarizeTurnUsage(log), { input: 110, cached: 68, output: 30, requests: 5, partial: false });
});
