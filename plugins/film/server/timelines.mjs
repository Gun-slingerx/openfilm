// @ts-check
/** Independent film documents in one project. A conversation remembers its last tab for
 * navigation. Each edit targets an explicit document. Legacy films stay in place. */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, readdir, rename } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { HttpError } from 'openfilm/kernel/server/http';
import { filmHtml } from '../lib/film-doc.mjs';
import { EMPTY_FILM, readProjectFilm, editProjectFilm } from './film.mjs';
import { srcInto, srcOutOf } from './compound.mjs';
import { readProjectSettings, patchProjectSettings } from './project-settings.mjs';
import { headFrom } from './parts.mjs';
import { clearPreviews } from './preview-cache.mjs';

export const DEFAULT_TIMELINE = 'main';
const INDEX = '.openfilm/timelines.json';
const ID = /^(main|tl-[a-f0-9]{32})$/;
/** @typedef {{ id: string, name: string, deleted?: boolean, deletedAt?: number, purging?: boolean, conversation?: string, current?: boolean }} Timeline */
/** @typedef {{ version: 1, revision: number, timelines: Timeline[] }} TimelineIndex */
/** @type {Map<string, Promise<unknown>>} */
const turns = new Map();

// Desktop commits recycle changes in a different process. Only reserve the
// index during the final write, never while measuring or hashing media.
/** @type {Map<string,{token:string,until:number}>} */
const reserved = new Map();
/** @param {string} root @param {string | undefined} [release] */
export function reserveTimelineIndex(root, release) {
  const key = resolve(root);
  if (release !== undefined) {
    if (reserved.get(key)?.token === release) reserved.delete(key);
    return { released: true };
  }
  if (turns.has(key) || (reserved.get(key)?.until ?? 0) > Date.now()) throw new HttpError(409, '时间线正在保存，请稍后重试');
  const hold = { token: randomUUID(), until: Date.now() + 60_000 };
  reserved.set(key, hold);
  return hold;
}

/** @template T @param {string} root @param {() => Promise<T>} run */
function serial(root, run) {
  const key = resolve(root);
  if ((reserved.get(key)?.until ?? 0) > Date.now()) return Promise.reject(new HttpError(409, '回收站正在更新，请稍后重试'));
  const next = (turns.get(key) ?? Promise.resolve()).then(run);
  const done = next.catch(() => {});
  turns.set(key, done);
  void done.then(() => { if (turns.get(key) === done) turns.delete(key); });
  return next;
}

/** @param {string} id */
function validId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(400, 'Invalid timeline id');
  return id;
}

/** @param {unknown} name */
function validName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\x00-\x1f]/.test(name)) {
    throw new HttpError(400, 'Timeline name must contain 1–80 characters');
  }
  return name.trim();
}

/** Refuse symlinked storage directories, including an existing destination file.
 * Project roots may themselves be symlinks; paths below them may not escape. */
async function safe(/** @type {string} */ root, /** @type {string} */ path) {
  let at = root;
  for (const part of path.split('/')) {
    if (!part || part === '.' || part === '..') throw new HttpError(400, 'Invalid timeline path');
    at = join(at, part);
    try { if ((await lstat(at)).isSymbolicLink()) throw new HttpError(409, 'Timeline storage cannot be a symbolic link'); }
    catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e; }
  }
  return at;
}

/** @param {string} root @returns {Promise<TimelineIndex>} */
export async function readTimelines(root) {
  const file = await safe(root, INDEX);
  let raw;
  try { raw = JSON.parse(await readFile(file, 'utf8')); }
  catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return { version: 1, revision: 0, timelines: [{ id: DEFAULT_TIMELINE, name: '时间线 01' }] };
    throw new HttpError(409, 'Timeline index cannot be read; it has not been overwritten');
  }
  if (raw?.version !== 1 || !Number.isSafeInteger(raw.revision) || raw.revision < 0 || !Array.isArray(raw.timelines)
    || !raw.timelines.length || raw.timelines.length > 1000) throw new HttpError(409, 'Invalid timeline index');
  const ids = new Set();
  for (const entry of raw.timelines) {
    if (!entry || !ID.test(entry.id) || ids.has(entry.id) || typeof entry.name !== 'string'
      || !entry.name.trim() || entry.name.length > 80 || (entry.deleted !== undefined && typeof entry.deleted !== 'boolean')) throw new HttpError(409, 'Invalid timeline entry');
    ids.add(entry.id);
  }
  if (!ids.has(DEFAULT_TIMELINE) || !raw.timelines.some((/** @type {Timeline} */ item) => !item.deleted)) throw new HttpError(409, 'Timeline index has no live timeline');
  return raw;
}

/** @param {string} root @param {TimelineIndex} index */
async function saveIndex(root, index) {
  const file = await safe(root, INDEX);
  await mkdir(dirname(file), { recursive: true });
  await writeAtomic(file, `${JSON.stringify(index, null, 2)}\n`);
}

/** @param {TimelineIndex} index @param {unknown} revision */
function checkRevision(index, revision) {
  if (!Number.isSafeInteger(revision) || revision !== index.revision) throw new HttpError(409, 'Timeline list changed; reload before editing');
}

/** @param {TimelineIndex} index @param {string} id @param {boolean} [deleted] */
function entryOf(index, id, deleted = false) {
  validId(id);
  const entry = index.timelines.find((item) => item.id === id && (deleted || !item.deleted));
  if (!entry) throw new HttpError(404, 'No such timeline');
  return entry;
}

/** @param {string} id */
export const timelineFolder = (id) => validId(id) === DEFAULT_TIMELINE ? '' : `timelines/${id}`;

/** @param {string} root @param {string} id */
export async function timelineRoot(root, id) {
  entryOf(await readTimelines(root), id);
  const folder = timelineFolder(id);
  const at = folder ? await safe(root, folder) : root;
  await safe(root, folder ? `${folder}/film.html` : 'film.html');
  return at;
}

/** @param {string} root @param {string} id */
export async function readTimeline(root, id) {
  const at = await timelineRoot(root, id);
  return { timelineId: id, file: `${timelineFolder(id) ? `${timelineFolder(id)}/` : ''}film.html`, ...(await readProjectFilm(at)) };
}

/** Creates an empty document or duplicates a film, sharing media but copying editable captions.
 * Writes the complete document before publishing its index entry. Failed preparation leaves
 * only an unreferenced new directory, never a broken entry or a modified source. */
export function createTimeline(/** @type {string} */ root, /** @type {{ revision: number, name: string, from?: string }} */ ask, active = DEFAULT_TIMELINE) {
  return serial(root, async () => {
    if (!ask || typeof ask !== 'object' || Array.isArray(ask)) throw new HttpError(400, 'A timeline request is required');
    const index = await readTimelines(root);
    checkRevision(index, ask.revision);
    const group = entryOf(index, active, true).conversation;
    if (ask.from !== undefined) requireGroup(index, active, ask.from);
    return appendTimeline(root, index, ask, group);
  });
}

/** @param {string} root @param {TimelineIndex} index @param {{name:string, from?:string}} ask @param {string} [conversation] */
async function appendTimeline(root, index, ask, conversation) {
  const name = validName(ask.name);
  if (index.timelines.length >= 1000) throw new HttpError(409, 'Timeline limit reached');
  const id = `tl-${randomUUID().replaceAll('-', '')}`;
  const folder = timelineFolder(id);
  const at = await safe(root, folder);
  // Never merge a newly created timeline into a directory left by an earlier document.
  await mkdir(dirname(at), { recursive: true });
  await mkdir(at);
  /** @type {import('./ops.mjs').FilmValue} */
  let value = { stage: { ...EMPTY_FILM.stage }, tracks: [] };
  let sourceRoot;
  let template = '';
  if (ask.from !== undefined) {
    sourceRoot = await timelineRoot(root, ask.from);
    const source = await readProjectFilm(sourceRoot);
    if (!source.value || !source.doc) throw new HttpError(409, 'Source timeline is unreadable');
    value = structuredClone(source.value);
    const sourceFolder = timelineFolder(ask.from);
    template = `${headFrom(source.text, folder, sourceFolder)}<body></body></html>`;
    const rebase = (/** @type {string} */ src) => srcInto(srcOutOf(src, sourceFolder), folder);
    for (const track of value.tracks) {
      for (const clip of track.clips) {
        clip.src = rebase(clip.src);
        if (typeof clip.style === 'string') clip.style = clip.style.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (_, q, src) => `url(${q}${rebase(src)}${q})`);
      }
      if (track.captions) {
        const src = track.captions.src;
        if (/^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(src)) throw new HttpError(409, 'Copy captions into the project before duplicating this timeline');
        const source = await realpath(resolve(sourceRoot, src));
        const within = relative(await realpath(root), source);
        if (within === '..' || within.startsWith(`..${sep}`) || !within) throw new HttpError(409, 'Caption file is outside the project');
        const caption = `captions/${randomUUID()}.vtt`;
        await mkdir(join(at, 'captions'), { recursive: true });
        await writeAtomic(join(at, caption), await readFile(source));
        track.captions.src = caption;
      }
    }
  }
  await writeAtomic(join(at, 'film.html'), filmHtml(value, template));
  if (sourceRoot) {
    await patchProjectSettings(at, await readProjectSettings(sourceRoot));
    for (const file of ['subtitles.json', 'markers.json']) {
      let contents;
      try { contents = await readFile(await safe(sourceRoot, `.openfilm/${file}`)); }
      catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') continue; throw e; }
      await mkdir(join(at, '.openfilm'), { recursive: true });
      await writeAtomic(join(at, '.openfilm', file), contents);
    }
  }
  const timeline = { id, name, ...(conversation ? { conversation } : {}) };
  const next = { ...index, revision: index.revision + 1, timelines: [...index.timelines, timeline] };
  await saveIndex(root, next);
  return { ...next, created: timeline };
}

/** @param {TimelineIndex} index @param {string} active @param {string} target */
export function requireGroup(index, active, target) {
  if (entryOf(index, active, true).conversation !== entryOf(index, target, true).conversation) throw new HttpError(404, 'No such timeline in this conversation');
}

/** @param {TimelineIndex} index @param {string} active */
export function conversationIndex(index, active) {
  const group = entryOf(index, active, true).conversation;
  return { ...index, timelines: index.timelines.filter(item => item.conversation === group) };
}

// Only a factory-empty document with no edit history is disposable. Unknown files
// (including imported media, captions or recovery data) always protect the conversation.
const scaffold = new Set(['.gitignore', 'id', 'document-view.json', 'history/config',
  'history/HEAD', 'history/info/exclude', 'history/openfilm.json']);
/** @param {string} dir @param {string} [prefix] */
async function untouched(dir, prefix = '') {
  for (const file of await readdir(dir, { withFileTypes: true })) {
    const path = prefix + file.name;
    if (file.isDirectory()) {
      if (!await untouched(join(dir, file.name), path + '/')) return false;
    } else if (!file.isFile() || !scaffold.has(path)) return false;
  }
  return true;
}

/** @param {string} root @param {string} conversation */
export function retireEmptyTimeline(root, conversation) {
  if (typeof conversation !== 'string' || !conversation) throw new HttpError(400, 'Missing conversation');
  return serial(root, async () => {
    const index = await readTimelines(root);
    const group = index.timelines.filter(t => t.conversation === conversation);
    if (!group.length) return { protected: false };
    const item = group[0];
    if (group.length !== 1 || item.deleted || item.name !== '时间线 01') return { protected: true };
    const main = item.id === DEFAULT_TIMELINE;
    const dir = main ? root : await safe(root, timelineFolder(item.id));
    const film = await readFile(await safe(dir, 'film.html'), 'utf8');
    if (film !== filmHtml({ stage: { ...EMPTY_FILM.stage }, tracks: [] }, '')) return { protected: true };
    if (main) {
      // The original document can contain project-wide assets. Never move it.
      if (index.timelines.length !== 1 || (await readdir(root)).some(n => !['film.html', '.openfilm'].includes(n))) return { protected: true };
      const history = await safe(root, '.openfilm/history');
      if (await lstat(history).catch(() => null)) {
        if (!await untouched(history, 'history/')) return { protected: true };
      }
      delete item.conversation;
      delete item.current;
      await saveIndex(root, { ...index, revision: index.revision + 1 });
      return { protected: false };
    }
    const kept = index.timelines.filter(t => t !== item);
    if (!kept.some(t => !t.deleted)) return { protected: true };
    for (const name of await readdir(dir)) {
      if (name === 'film.html') continue;
      if (name !== '.openfilm' || !await untouched(await safe(dir, name))) return { protected: true };
    }
    const recovery = await safe(root, '.openfilm/retired-timelines');
    await mkdir(recovery, { recursive: true });
    const dest = join(recovery, item.id + '-' + randomUUID());
    await rename(dir, dest);
    try {
      await saveIndex(root, { ...index, revision: index.revision + 1, timelines: kept });
    } catch (error) {
      await rename(dest, dir);
      throw error;
    }
    return { protected: false };
  });
}

/** @param {string} root @param {string} active @param {string} conversation */
export function conversationTimeline(root, active, conversation) {
  if (typeof conversation !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(conversation)) throw new HttpError(400, 'Invalid conversation id');
  return serial(root, async () => {
    const index = await readTimelines(root);
    const live = index.timelines.filter(item => !item.deleted && item.conversation === conversation);
    if (live.length) return (live.find(item => item.current) ?? live[0]).id;
    if (index.timelines.every(item => !item.conversation)) {
      const initial = index.timelines.find(item => item.id === active && !item.deleted) ?? index.timelines.find(item => !item.deleted);
      for (const item of index.timelines) { item.conversation = conversation; item.current = item === initial; }
      await saveIndex(root, index);
      return /** @type {Timeline} */ (initial).id;
    }
    return (await appendTimeline(root, index, {name: '时间线 01'}, conversation)).created.id;
  });
}

/** @param {string} root @param {string} active @param {string} target */
export function selectTimeline(root, active, target) {
  return serial(root, async () => {
    const index = await readTimelines(root);
    requireGroup(index, active, target);
    const entry = entryOf(index, target);
    const at = await timelineRoot(root, target);
    if (entry.conversation && !entry.current) {
      for (const item of index.timelines) if (item.conversation === entry.conversation) item.current = item === entry;
      await saveIndex(root, index);
    }
    return at;
  });
}

/** Deletion is a tombstone, so undo never reconstructs media or overwrites another document.
 * Permanent cleanup is a separate operation; no shared assets are touched here. */
export function updateTimeline(/** @type {string} */ root, /** @type {string} */ id, /** @type {{ revision: number, name?: string, deleted?: boolean }} */ ask, active = id) {
  return serial(root, async () => {
    if (!ask || typeof ask !== 'object' || Array.isArray(ask)) throw new HttpError(400, 'A timeline request is required');
    const index = await readTimelines(root);
    checkRevision(index, ask.revision);
    requireGroup(index, active, id);
    const entry = entryOf(index, id, true);
    if (ask.deleted !== undefined && typeof ask.deleted !== 'boolean') throw new HttpError(400, 'deleted must be boolean');
    if (ask.deleted && !entry.deleted && conversationIndex(index, id).timelines.filter((item) => !item.deleted).length === 1) throw new HttpError(409, 'Keep at least one timeline');
    if (entry.purging) throw new HttpError(409, '正在清理，暂不可操作');
    if (ask.deleted && entry.conversation?.startsWith('order-')) throw new HttpError(409, '工作台订单受保护');
    const changed = { ...entry, ...(ask.name !== undefined ? { name: validName(ask.name) } : {}), ...(ask.deleted !== undefined ? { deleted: ask.deleted } : {}) };
    if (ask.deleted === true && !entry.deleted) changed.deletedAt = Date.now();
    if (ask.deleted === false) delete changed.deletedAt;
    const next = { ...index, revision: index.revision + 1, timelines: index.timelines.map((item) => item.id === id ? changed : item) };
    await saveIndex(root, next);
    if (ask.deleted === true) clearPreviews(id === DEFAULT_TIMELINE ? root : await safe(root, timelineFolder(id)));
    return next;
  });
}

/** Timeline existence and edits share the lifecycle lock: a delayed edit cannot resurrect a deleted timeline. */
export function editTimeline(/** @type {string} */ root, /** @type {string} */ id, /** @type {string | null} */ base, /** @type {import('./ops.mjs').Op[]} */ ops, undo = false) {
  return serial(root, async () => editProjectFilm(await timelineRoot(root, id), base, ops, { undo }));
}

/** Per-timeline settings, with the legacy timeline keeping its existing settings file. */
export function updateTimelineSettings(/** @type {string} */ root, /** @type {string} */ id, /** @type {Record<string, unknown>} */ patch) {
  return serial(root, async () => patchProjectSettings(await timelineRoot(root, id), patch));
}

/** The document scope used by the existing editor, preview, export and agent APIs.
 * Nested documents have their own stable internal project handle, but are parts of one
 * library project (declared in plugin.json), never separate library projects. */
export async function timelineOwner(/** @type {string} */ root, allowDeletedDefault = false) {
  const id = basename(root);
  if (basename(dirname(root)) === 'timelines' && /^tl-[a-f0-9]{32}$/.test(id)) {
    const owner = dirname(dirname(root));
    await timelineRoot(owner, id);
    return { root: owner, id };
  }
  entryOf(await readTimelines(root), DEFAULT_TIMELINE, allowDeletedDefault);
  return { root, id: DEFAULT_TIMELINE };
}

// A re-dispatch gets another document, but stays in the same order conversation.
/** @param {string} root @param {string} conversation @param {string} id @param {boolean} select */
export function attachDelivery(root, conversation, id, select) {
  if (!/^order-[a-f0-9]{32}$/.test(conversation) || !/^tl-[a-f0-9]{32}$/.test(id)) {
    throw new HttpError(400, 'Invalid delivery');
  }
  return serial(root, async () => {
    const index = await readTimelines(root);
    const folder = timelineFolder(id);
    const marker = await safe(root, folder + '/.openfilm/delivery.json');
    if (JSON.parse(await readFile(marker, 'utf8')).conversation !== conversation ||
        !(await lstat(await safe(root, folder + '/film.html'))).isFile()) throw new HttpError(409, 'Missing delivery');
    const existing = index.timelines.find(t => t.id === id);
    if (existing && (existing.deleted || existing.conversation !== conversation)) throw new HttpError(409, 'Delivery changed');
    const group = index.timelines.filter(t => t.conversation === conversation);
    if (!existing) {
      if (index.timelines.length >= 1000) throw new HttpError(409, 'Timeline limit reached');
      index.timelines.push({ id, conversation, name: '剪辑 ' + String(group.length + 1).padStart(2, '0') });
    }
    if (select || !existing) {
      for (const t of index.timelines) if (t.conversation === conversation) t.current = t.id === id;
      await saveIndex(root, { ...index, revision: index.revision + 1 });
    }
    return { id };
  });
}
