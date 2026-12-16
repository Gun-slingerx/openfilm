import { availableParallelism, freemem } from 'node:os';

export async function prepareQueue(
  targets,
  prepare,
  concurrency = availableParallelism() >= 4 && freemem() > 1.5 * 2 ** 30 ? 2 : 1
) {
  const results = [];
  let next = 0;
  async function worker() {
    while (next < targets.length) {
      const i = next++;
      const { id, cwd } = targets[i];
      try {
        results[i] = { id, ...(await prepare(cwd)) };
      } catch (e) {
        results[i] = { id, ok: false, error: e.message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, concurrency, targets.length) }, worker));
  return results;
}

export async function prepareBatch(targets) {
  const { runActionCommand } = await import('./action-cli.mjs');
  return prepareQueue(targets, async (cwd) => {
    const lines = [];
    const out = (line) => lines.push(line);
    const code = await runActionCommand(['prepare-media'], 'openfilm', { cwd, out, say: out });
    if (code !== 0) throw Error(lines.join(' ') || 'prepare-media unavailable');
    return { ok: true, ...JSON.parse(lines[0]) };
  });
}
