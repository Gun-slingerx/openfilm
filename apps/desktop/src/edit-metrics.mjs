// Union of tool intervals, not their sum. The remainder includes network and agent scheduling.
export function editMetrics(start) {
  const active = new Set();
  let first,
    begin,
    tools = 0,
    failed = 0,
    toolMs = 0;
  return {
    note(u, now) {
      if (!u) return;
      first ??= now;
      const id = u.toolCallId;
      if (!id) return;
      if ((u.status === 'in_progress' || u.status === 'pending') && !active.has(id)) {
        if (!active.size) begin = now;
        active.add(id);
        tools++;
      }
      if (['completed', 'failed', 'cancelled'].includes(u.status) && active.delete(id)) {
        if (u.status === 'failed') failed++;
        if (!active.size) toolMs += now - begin;
      }
    },
    end(now) {
      const elapsedMs = now - start;
      const busy = toolMs + (active.size ? now - begin : 0);
      return {
        elapsedMs,
        firstEventMs: first == null ? null : first - start,
        tools,
        failed,
        toolMs: busy,
        otherMs: elapsedMs - busy,
      };
    },
  };
}
