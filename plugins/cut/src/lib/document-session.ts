/** Small document UI state only; never keep players, DOM nodes, media or project snapshots.
 * Per-document keys survive a timeline switch and a reload without a database write per frame. */
export type DocumentView = { timeMs?: number; selected?: readonly string[]; zoom?: number; left?: number; top?: number };
const cache = new Map<string, DocumentView>();
export function seedDocumentView(id: string, initial?: DocumentView): void {
  if (cache.has(id) || !initial) return;
  const saved = documentView(id);
  cache.set(id, { ...initial, ...saved });
}
export function rememberDocumentView(id: string, patch: DocumentView): void {
  const next = { ...documentView(id), ...patch };
  cache.delete(id); cache.set(id, next);
  if (cache.size > 100) cache.delete(cache.keys().next().value!);
}
export function documentView(id: string): DocumentView {
  if (cache.has(id)) return cache.get(id)!;
  try {
    const raw = JSON.parse(sessionStorage.getItem(`openfilm.document-view.${id}`) || '{}');
    const out: DocumentView = {};
    for (const field of ['timeMs', 'zoom', 'left', 'top'] as const) {
      if (typeof raw[field] === 'number' && Number.isFinite(raw[field]) && raw[field] >= 0) out[field] = raw[field];
    }
    if (Array.isArray(raw.selected)) out.selected = raw.selected.filter((s: unknown) => typeof s === 'string').slice(0, 1000);
    cache.set(id, out);
    return out;
  } catch { return {}; }
}
export function keepDocumentView(id: string, patch: DocumentView): void {
  rememberDocumentView(id, patch);
  const next = documentView(id);
  try { sessionStorage.setItem(`openfilm.document-view.${id}`, JSON.stringify(next)); } catch { /* memory still works when browser storage is full */ }
}
