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
