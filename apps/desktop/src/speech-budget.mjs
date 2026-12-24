import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

// Per-timeline safety bounds, independent of model preferences.
const cap = Object.freeze({ maxRequests: 3, maxInput: 60000, maxOutput: 20000, checks: 3, repairs: 1, maxMs: 180000 });

export const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

// Only decision metadata, never a media file or a copy of the film. An interrupted
// request is charged its reservation until the provider returns actual usage.
export async function speechBudget({ cacheDir, key, signal, records, ask, notify, name, route, now = Date.now }) {
  const started = now();
  const file = cacheDir && join(cacheDir, digest(key) + '.json');
  const state = file
    ? await readFile(file, 'utf8').then(JSON.parse, (e) => {
        if (e.code !== 'ENOENT') throw e;
        return {};
      })
    : {};
  state.calls ??= [];
  const spent = state.elapsedMs ?? 0;
  const usage = () =>
    state.calls.reduce(
      (v, c) => {
        v.input += c.input;
        v.cached += c.cached;
        v.output += c.output;
        v.partial ||= !!c.pending;
        return v;
      },
      {
        input: 0,
        cached: 0,
        output: 0,
        requests: state.calls.length,
        elapsedMs: spent + now() - started,
        partial: false,
      }
    );
  const save = async () => {
    if (!file) return;
    state.elapsedMs = usage().elapsedMs;
    await mkdir(cacheDir, { recursive: true, mode: 0o700 });
    const tmp = file + '.' + randomUUID();
    try {
      await writeFile(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
  };
  function progress(stage) {
    notify(name + ' · ' + stage, { timeline: name, stage, route, ...cap, ...usage() });
  }
  function remaining() {
    signal.throwIfAborted();
    const ms = cap.maxMs - usage().elapsedMs;
    if (ms <= 0) throw Error('达到本条时间线耗时上限，已暂停');
    return ms;
  }
  async function request(system, data) {
    const used = usage();
    // A byte upper bound for the content plus headroom for the two chat messages.
    const input = Buffer.byteLength(system) + Buffer.byteLength(JSON.stringify(data)) + 384;
    const maxTokens = Math.min(
      16384,
      cap.maxOutput - used.output,
      used.requests === 0 ? Math.ceil(cap.maxOutput * 0.6) : cap.maxOutput
    );
    if (used.requests >= cap.maxRequests || input + used.input > cap.maxInput || maxTokens < 256)
      throw Error('已达到本条时间线的请求或 Token 预算，未追加请求');
    remaining();
    const slot = { input, output: maxTokens, cached: 0, pending: true };
    state.calls.push(slot);
    await save();
    const n = records.length;
    try {
      const result = await ask(name, system, data, { timeout: remaining(), maxTokens });
      state.reply = result;
      return result;
    } finally {
      const record = records[n],
        u = record?.answer?.usage;
      if (u)
        Object.assign(slot, { input: u.input + u.cacheRead, cached: u.cacheRead, output: u.output, pending: false });
      await save();
    }
  }
  return { state, cap, usage, remaining, progress, request, save };
}
