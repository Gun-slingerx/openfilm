/** Read only usage from DeepSeek Harness's local v4 session journal. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const MAX_FILE = 16 * 1024 * 1024;
const MAX_DECODED = 64 * 1024 * 1024;
const isCount = value => Number.isSafeInteger(value) && value >= 0;

function* events(file) {
  const size = statSync(file).size;
  if (size > (file.endsWith('.zstd') ? MAX_FILE : MAX_DECODED)) return;
  const bytes = readFileSync(file);
  if (!file.endsWith('.zstd')) {
    for (const line of bytes.toString('utf8').split('\n')) if (line) yield JSON.parse(line);
    return;
  }
  // Harness appends independent zstd frames. Node decodes one frame at a time.
  let decoded = 0;
  const frames = [];
  for (let offset = 0; offset < bytes.length;) {
    if (decoded >= MAX_DECODED) return;
    let result;
    try {
      result = zstdDecompressSync(bytes.subarray(offset), { info: true, maxOutputLength: MAX_DECODED - decoded });
    } catch {
      // A live session may have a partially written final frame.
      break;
    }
    const consumed = result.engine.bytesWritten;
    if (consumed <= 0) break;
    frames.push(result.buffer);
    decoded += result.buffer.length;
    offset += consumed;
  }
  for (const line of Buffer.concat(frames, decoded).toString('utf8').split('\n')) {
    if (line) yield JSON.parse(line);
  }
}

function usageOf(sample) {
  if (!sample || !isCount(sample.inputTokens) || !isCount(sample.outputTokens)) return null;
  const cacheRead = sample.cacheReadTokens ?? 0;
  const cacheWrite = sample.cacheWriteTokens ?? 0;
  if (!isCount(cacheRead) || !isCount(cacheWrite)) return null;
  if (sample.totalTokens != null && sample.totalTokens !== sample.inputTokens + sample.outputTokens + cacheRead + cacheWrite) return null;
  return { input: sample.inputTokens, output: sample.outputTokens, cacheRead, cacheWrite };
}

function callsOf(file, sessionId, from, to) {
  const rows = events(file);
  const header = rows.next().value;
  if (header?.type !== 'session' || header.id !== sessionId) return [];
  // The journal can repeat the same attempt at assistant/message and step/end.
  // Timestamps and token counts are not IDs: a retry can finish in the same ms.
  const attempts = new Map();
  const calls = [];
  let turn;
  let ended = false;
  function begin(step) {
    const previous = attempts.get(step);
    const attempt = (previous?.attempt ?? -1) + 1;
    const call = {
      startedAt: null, ms: 0, messages: [], toolsUnknown: true,
      answer: { role: 'assistant', content: [], usage: null, usageId: JSON.stringify([sessionId, turn, step, attempt]) },
    };
    calls.push(call);
    attempts.set(step, { attempt, call });
    return call;
  }
  for (const { type, time, data } of rows) {
    if (time > to) break;
    if (type === 'turn/start' && time >= from && data?.turn != null) {
      if (turn != null) return []; // Ambiguous window: do not add another turn's tokens.
      turn = data.turn;
      continue;
    }
    if (turn == null || ended || data?.turn !== turn) continue;
    if (type === 'turn/end') { ended = true; continue; }
    const step = data.step;
    if (step == null) continue;
    if (type === 'step/start' || type === 'llm/retry-started') {
      begin(step);
    } else if (type === 'assistant/message' || type === 'assistant/attempt' || type === 'llm/retry' || type === 'step/end') {
      const call = attempts.get(step)?.call ?? begin(step);
      if (call.answer.usage) continue;
      const stream = Array.isArray(data.stream) ? data.stream : [];
      const sample = data.usage ?? stream.findLast(record => record?.type === 'chunk' && record.chunk?.type === 'usage')?.chunk.usage;
      call.startedAt = time;
      call.answer.usage = usageOf(sample);
    }
  }
  if (calls.length && !ended) calls.at(-1).answer.incomplete = true;
  return calls;
}

export function deepseekRecordCalls({ sessionId, home, env, from = 0, to = Infinity }) {
  if (typeof sessionId !== 'string' || !/^[\w-]{8,80}$/.test(sessionId)) return null;
  const root = join(env.DSH_HOME || join(home, '.dsh'), 'sessions');
  let folders;
  try { folders = readdirSync(root, { withFileTypes: true }); } catch { return null; }
  for (const folder of folders) {
    if (!folder.isDirectory()) continue;
    for (const name of ['session.v4.jsonl.zstd', 'session.v4.jsonl']) {
      const file = join(root, folder.name, sessionId, name);
      try {
        const calls = callsOf(file, sessionId, from, to);
        if (calls.length) return { file, calls };
      } catch { /* Missing, unreadable, or a format this reader does not recognize. */ }
    }
  }
  return null;
}
