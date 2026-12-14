/** Summarize request usage, never ACP context-window snapshots. No prompts leave this module. */
export function summarizeTurnUsage(log) {
  const result = { input: 0, output: 0, cached: 0, requests: 0, partial: Boolean(log?.callsCut) };
  for (const call of log?.calls ?? []) {
    const u = call.answer?.usage;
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
