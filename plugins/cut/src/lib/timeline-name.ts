/** Deleted entries remain recoverable, but no longer reserve a display number. */
export function nextTimelineName(entries: readonly { name: string; deleted?: boolean }[]): string {
  const used = new Set<number>();
  for (const entry of entries) {
    if (entry.deleted) continue;
    const match = /^(?:时间线|时间轴)\s*(\d+)$/.exec(entry.name.trim());
    if (match) used.add(Number(match[1]));
  }
  let number = 1;
  while (used.has(number)) number++;
  return `时间线 ${String(number).padStart(2, '0')}`;
}
