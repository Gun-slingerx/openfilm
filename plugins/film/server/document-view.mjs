// @ts-check
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { HttpError } from 'openfilm/kernel/server/http';

/** UI state, separate from film revisions and history; saved at tab switches, not playback ticks. */
export function checkedView(/** @type {unknown} */ raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'A document view is required');
  const input = /** @type {Record<string, unknown>} */ (raw);
  /** @type {{ timeMs?: number, zoom?: number, left?: number, top?: number, selected?: string[] }} */
  const out = {};
  for (const field of /** @type {const} */ (['timeMs', 'zoom', 'left', 'top'])) {
    const v = input[field];
    if (v !== undefined) {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e12) throw new HttpError(400, 'Invalid document view');
      out[field] = v;
    }
  }
  if (input.selected !== undefined) {
    if (!Array.isArray(input.selected) || input.selected.length > 1000 || !input.selected.every((id) => typeof id === 'string' && id.length <= 500)) throw new HttpError(400, 'Invalid selection');
    out.selected = input.selected;
  }
  return out;
}
export async function readDocumentView(/** @type {string} */ root) {
  try { return checkedView(JSON.parse(await readFile(join(root, '.openfilm/document-view.json'), 'utf8'))); }
  catch { return {}; }
}
export async function writeDocumentView(/** @type {string} */ root, /** @type {unknown} */ raw) {
  const view = checkedView(raw);
  for (const file of ['.openfilm', '.openfilm/document-view.json']) {
    try { if ((await lstat(join(root, file))).isSymbolicLink()) throw new HttpError(409, 'Document view storage cannot be a symbolic link'); }
    catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e; }
  }
  await mkdir(join(root, '.openfilm'), { recursive: true });
  await writeAtomic(join(root, '.openfilm/document-view.json'), JSON.stringify(view));
  return view;
}
