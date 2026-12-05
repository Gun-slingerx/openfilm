/** Only presentation is paged; the full conversation remains available to sending/recovery/undo. */
export const HISTORY_PAGE_SIZE = 8;
export function historyStart(ids: readonly string[], first: string | null): number {
  const found = first === null ? -1 : ids.indexOf(first);
  return found < 0 ? Math.max(0, ids.length - HISTORY_PAGE_SIZE) : found;
}
export function earlierHistoryStart(start: number): number { return Math.max(0, start - HISTORY_PAGE_SIZE); }
