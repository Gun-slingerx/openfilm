// Do not deduplicate by usage, timestamp or text. Identical replies can be
// independently billed. Older direct batch calls are replayed as a prefix by
// the record worker; use the complete saved stage record only for those.
export function uniqueModelCalls(calls) {
  const kept = [];
  const ids = new Map();
  for (const call of calls) {
    const id = call?.answer?.usageId ?? call?.recordId ??
      (call?.stage && Number.isFinite(call.startedAt) ? JSON.stringify(call) : null);
    if (id == null || !ids.has(id)) {
      if (id != null) ids.set(id, kept.length);
      kept.push(call);
      continue;
    }
    // A later journal read may contain the trailing usage chunk or turn/end.
    const earlier = kept[ids.get(id)];
    if (call.answer?.usage && (!earlier.answer?.usage || earlier.answer.incomplete)) {
      kept[ids.get(id)] = { ...earlier, answer: call.answer };
    }
  }
  return kept;
}

/** Summarize request usage, never ACP context-window snapshots. No prompts leave this module. */
export function summarizeTurnUsage(log) {
  const result = { input: 0, output: 0, cached: 0, requests: 0, partial: Boolean(log?.callsCut) };
  const calls = uniqueModelCalls(log?.calls ?? []);
  // Old model snapshots could contain only the last segment after a resume.
  // Never infer a missing segment's usage from the context-window size.
  const starts = (log?.events ?? []).filter(e => (e.kind === 'prompt' || e.kind === 'resume') && Number.isFinite(e.t));
  if (starts.some(e => e.kind === 'resume')) {
    result.partial ||= starts[0].kind !== 'prompt' || starts.some((event, i) =>
      !calls.some(c => c?.startedAt != null && c.startedAt >= event.t && c.startedAt < (starts[i + 1]?.t ?? Infinity)));
  }
  for (const call of calls) {
    const u = call?.answer?.usage;
    if (call?.answer?.incomplete) result.partial = true;
    if (!u || !['input', 'output'].every(k => typeof u[k] === 'number' && Number.isFinite(u[k]) && u[k] >= 0)) { result.partial = true; continue; }
    const cached = Number.isFinite(u.cacheRead) && u.cacheRead >= 0 ? u.cacheRead : 0;
    const written = Number.isFinite(u.cacheWrite) && u.cacheWrite >= 0 ? u.cacheWrite : 0;
    result.input += u.input + cached + written;
    result.cached += cached;
    result.output += u.output; // reasoning tokens are already part of output
    result.requests++;
  }
  return result;
}
