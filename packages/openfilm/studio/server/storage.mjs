// @ts-check
/**
 * The room the person's projects take on disk, and the part of it that can be given back.
 *
 * A project's folder holds its work (film.html, its pages, assets/) and, hidden in `.openfilm/`, what Studio keeps for
 * it: versions, conversations and logs, and a cache. The cache is what can be made again from the work: frames and
 * waveforms for the timeline, lighter copies of heavy footage for the preview, copies a render seeks in, the parts of
 * a render, what `look` drew. It grows unseen (half an hour of footage can leave gigabytes of it), so Settings says
 * how much there is and clears it. Whatever is cleared is made again the next time it is needed, and nothing else is
 * touched: not the work, not the versions, not what a conversation keeps to undo a turn (`turn-files`, in the cache
 * folder too).
 *
 * The largest of it goes by itself: the copies of footage a render seeks in and the preview plays are kept for as long
 * as they are used, and swept away once no one used them for a month, or their footage changed (sweepProjectCopies).
 *
 * Media kept elsewhere and linked (src/media-links.mjs) takes no room in the project: a link is not followed.
 */
import { lstat, readdir, unlink, rmdir, readFile } from 'node:fs/promises';
import { basename, join, relative, isAbsolute } from 'node:path';
import { libraryRoot, sharedPref, savedRoot, sharedHome, studioHomeDir } from '../../src/locations.mjs';
import { sweepSeek } from '../../src/seekable.mjs';
import { mySkillsDir } from '../../src/skills.mjs';
import { TOOL_DIR, listProjects } from './projects.mjs';
import { sweepProxies } from './proxies.mjs';

/** The cache's folders that hold only what can be made again. */
const CLEARABLE = new Set([
  'audio',
  'frames',
  'look',
  'pageframes',
  'posters',
  'preview',
  'probe',
  'render',
  'seek',
  'waves',
  'proxies',
  'playable',
  'commits',
  'export',
]);
/** The ones a render, an export or an agent at work reads back before it is done: left alone while one may be running. */
const IN_USE = new Set(['render', 'seek', 'export', 'look']);
/** Written this recently, a render's parts are a render under way (one started from a terminal is not Studio's to know of). */
const RECENT = 15 * 60_000;

const DAY = 86400000;
const timeline = /^tl-[a-zA-Z0-9_-]+$/;
const directory = async (/** @type {string} */ path) => (await lstat(path).catch(() => null))?.isDirectory() === true;
const entries = async (/** @type {string} */ path) => readdir(path, { withFileTypes: true }).catch(() => []);

/** Only descend into physical directories, including at the boundaries of a timeline. */
async function scopes(/** @type {string} */ root) {
  const list = [{ root, deleted: false }];
  const base = join(root, 'timelines');
  if (!(await directory(base))) return list;
  const deleted = new Set();
  if (await directory(join(root, TOOL_DIR))) {
    const index = join(root, TOOL_DIR, 'timelines.json');
    if ((await lstat(index).catch(() => null))?.isFile()) {
      try {
        for (const t of JSON.parse(await readFile(index, 'utf8')).timelines) if (t.deleted === true) deleted.add(t.id);
      } catch {
        /* missing or invalid index: no shortened retention */
      }
    }
  }
  for (const e of await entries(base))
    if (e.isDirectory() && timeline.test(e.name)) list.push({ root: join(base, e.name), deleted: deleted.has(e.name) });
  return list;
}

/** @typedef {{path:string, bytes:number, kind:string, removed:boolean, newest:number, lastWrite:number, files:{path:string,ino:number,mtime:number,size:number}[], dirs:string[], blocked:boolean, dev:number, ino:number}} Bucket */
/** Read each inode once. Attribute shared files to durable media before undo and cache entries. */
async function scan(/** @type {string} */ root, seen = new Set(), now = Date.now()) {
  const usage = {
    total: 0,
    media: 0,
    cache: 0,
    clearable: 0,
    history: 0,
    talk: 0,
    undo: 0,
    logs: 0,
    temporary: 0,
    deleted: 0,
    deletedCount: 0,
    expired: 0,
    proxies: 0,
    look: 0,
    deduplicated: 0,
  };
  const all = await scopes(root);
  const deleted = new Set(all.filter((s) => s.deleted).map((s) => basename(s.root)));
  usage.deletedCount = deleted.size;
  /** @type {Map<string,Bucket>} */
  const buckets = new Map();
  /** @type {Set<string>} */
  const rendering = new Set();
  /** @type {Map<string, {rank:number, add:()=>void}>} */
  const shared = new Map();
  async function visit(
    /** @type {string} */ dir,
    /** @type {string[]} */ parts,
    /** @type {Bucket | undefined} */ bucket = undefined
  ) {
    const nested = parts[0] === 'timelines' && timeline.test(parts[1] ?? '');
    const [area, section, kind] = nested ? parts.slice(2) : parts;
    const tool = area === TOOL_DIR;
    const cache = tool && section === 'cache';
    const removed = nested && deleted.has(parts[1]);
    const temporary = /^\..+-work$/.test(area ?? '');
    if (cache && kind && !bucket && CLEARABLE.has(kind)) {
      const st = await lstat(dir).catch(() => null);
      if (!st?.isDirectory()) return;
      bucket = {
        path: dir,
        bytes: 0,
        kind,
        removed,
        newest: st.mtimeMs,
        lastWrite: st.mtimeMs,
        files: [],
        dirs: [],
        blocked: false,
        dev: st.dev,
        ino: st.ino,
      };
      buckets.set(dir, bucket);
    }
    if (bucket) bucket.dirs.push(dir);
    for (const e of await entries(dir)) {
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (bucket && bucket.path === dir) {
          const m = (await lstat(path).catch(() => null))?.mtimeMs ?? now;
          bucket.lastWrite = Math.max(bucket.lastWrite, m);
          bucket.newest = Math.max(bucket.newest, m);
        }
        await visit(path, [...parts, e.name], bucket);
        continue;
      }
      const st = await lstat(path).catch(() => null);
      if (!st?.isFile()) {
        if (bucket) bucket.blocked = true;
        continue;
      }
      const bytes = st.size;
      if (bucket) {
        bucket.newest = Math.max(bucket.newest, st.mtimeMs);
        if (st.nlink > 1) bucket.blocked = true;
        if (bucket.path === dir) bucket.lastWrite = Math.max(bucket.lastWrite, st.mtimeMs);
        bucket.files.push({ path, ino: st.ino, mtime: st.mtimeMs, size: bytes });
        bucket.bytes += bytes;
      }
      const add = () => {
        usage.total += bytes;
        if (removed) usage.deleted += bytes;
        if (area === 'assets') usage.media += bytes;
        if (temporary) usage.temporary += bytes;
        if (cache) {
          usage.cache += bytes;
          if (kind === 'turn-files') usage.undo += bytes;
          if (kind === 'proxies') usage.proxies += bytes;
          if (kind === 'look') usage.look += bytes;
        } else if (tool && section === 'history') usage.history += bytes;
        else if (tool && (section === 'chat' || section === 'logs')) {
          usage.talk += bytes;
          if (section === 'logs') usage.logs += bytes;
        }
      };
      if (st.nlink === 1 || !st.ino) {
        add();
        continue;
      }
      const key = st.dev + ':' + st.ino;
      const rank = (cache ? 4 : area === 'assets' ? 0 : 2) + Number(removed);
      const prev = shared.get(key);
      if (prev || seen.has(key)) usage.deduplicated += bytes;
      if (!seen.has(key) && (!prev || rank < prev.rank)) shared.set(key, { rank, add });
    }
  }
  await visit(root, []);
  for (const [key, file] of shared) {
    seen.add(key);
    file.add();
  }
  for (const b of buckets.values())
    if (['render', 'export'].includes(b.kind) && now - b.lastWrite < RECENT) rendering.add(join(b.path, '..'));
  const candidates = [];
  for (const b of buckets.values()) {
    if (b.blocked) continue;
    usage.clearable += b.bytes;
    if (IN_USE.has(b.kind) && rendering.has(join(b.path, '..'))) continue;
    const days = b.kind === 'look' ? 3 : b.removed ? 7 : 30;
    const expired = now - b.newest >= days * DAY;
    if (expired) usage.expired += b.bytes;
    candidates.push({ ...b, expired });
  }
  return { usage, candidates };
}

export async function projectUsage(/** @type {string} */ root, seen = new Set()) {
  return (await scan(root, seen)).usage;
}

/** @param {string} root @param {{busy?:boolean, now?:number, expiredOnly?:boolean, active?:()=>Promise<boolean>, preview?:boolean}} [o] */
export async function clearProjectCache(
  root,
  { busy = false, now = Date.now(), expiredOnly = false, active, preview = false } = {}
) {
  if (await active?.()) return 0;
  const { candidates } = await scan(root, new Set(), now);
  let freed = 0;
  for (const b of candidates) {
    if ((busy && IN_USE.has(b.kind)) || (expiredOnly && !b.expired) || !b.bytes) continue;
    if (preview) {
      freed += b.bytes;
      continue;
    }
    if (await active?.()) break;
    const st = await lstat(b.path).catch(() => null);
    if (!st?.isDirectory() || st.dev !== b.dev || st.ino !== b.ino || st.mtimeMs > b.newest) continue;
    // Never remove a directory recursively. A render may have started since the scan.
    let count = 0;
    for (const f of b.files) {
      if (++count % 32 === 0 && (await active?.())) return freed;
      const info = await lstat(f.path).catch(() => null);
      if (
        !info?.isFile() ||
        info.nlink !== 1 ||
        info.ino !== f.ino ||
        info.dev !== b.dev ||
        info.mtimeMs !== f.mtime ||
        info.size !== f.size
      )
        continue;
      try {
        await unlink(f.path);
        freed += f.size;
      } catch {
        /* locked or changed */
      }
    }
    for (const dir of b.dirs.reverse()) await rmdir(dir).catch(() => {});
  }
  return freed;
}

/**
 * Sweep the copies of footage of every listed project that is there (src/cache-sweep.mjs): the copies a render seeks
 * in (src/seekable.mjs sweepSeek) and the preview's proxies (proxies.mjs sweepProxies) that no one used for a month,
 * and after a day those of footage changed since. A project is swept whether it is open or not: one not opened for
 * months would keep its copies for good otherwise. Each folder once a day (`force`: now). Returns the bytes given back.
 * @param {{ now?: number, force?: boolean, active?:()=>Promise<boolean> }} [options]
 */
export async function sweepProjectCopies(options) {
  let bytes = 0;
  const autoClean = sharedPref('storageAutoClean') === true;
  for (const p of (await listProjects()).filter((p) => !p.missing)) {
    for (const scope of await scopes(p.path)) {
      if (scope.root !== p.path && !autoClean) continue;
      if (await options?.active?.()) return bytes;
      const tool = join(scope.root, TOOL_DIR);
      if (!(await directory(tool)) || !(await directory(join(tool, 'cache')))) continue;
      for (const [name, sweep] of /** @type {const} */ ([
        ['seek', sweepSeek],
        ['proxies', sweepProxies],
      ])) {
        if (await directory(join(tool, 'cache', name))) bytes += (await sweep(scope.root, options)).bytes;
      }
    }
    if (autoClean)
      bytes += await clearProjectCache(p.path, { expiredOnly: true, active: options?.active, now: options?.now });
  }
  if (bytes) kept = null;
  return bytes;
}

/** The bytes a folder takes, links not followed (0: not there). @param {string} dir */
async function folderSize(dir, seen = new Set()) {
  let bytes = 0;
  for (const e of await entries(dir)) {
    const path = join(dir, e.name);
    if (e.isDirectory()) bytes += await folderSize(path, seen);
    else if (e.isFile()) {
      const st = await lstat(path).catch(() => null);
      if (!st?.isFile()) continue;
      const key = st.dev + ':' + st.ino;
      if (st.ino && seen.has(key)) continue;
      if (st.ino) seen.add(key);
      bytes += st.size;
    }
  }
  return bytes;
}

const inside = (/** @type {string} */ root, /** @type {string} */ path) => {
  const r = relative(root, path);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

/**
 * Every listed project that is there, with what it takes, the biggest first (`linked`: a folder elsewhere, opened in
 * place, not in the projects' folder), and the sums; and the room OpenFilm's other folders take: the person's own media
 * and skills, and what the app keeps for itself (models, the library it downloaded, its logs).
 *
 * Not the exports: a film exported is the person's own file, in a folder of theirs (the Desktop, unless they pick
 * another), among everything else they keep there, and that folder is not OpenFilm's to count (#539).
 * @param {string} root @param {string} savedPath
 */
async function measure(root, savedPath) {
  const projects = [];
  const seen = new Set();
  for (const p of (await listProjects()).filter((p) => !p.missing))
    projects.push({
      id: p.id,
      name: p.name || basename(p.path),
      path: p.path,
      linked: !inside(root, p.path),
      ...(await projectUsage(p.path, seen)),
    });
  projects.sort((a, b) => b.total - a.total);
  const homes = [...new Set([studioHomeDir(), sharedHome()])];
  const saved = await folderSize(savedPath, seen);
  const skills = await folderSize(mySkillsDir(), seen);
  const app = await Promise.all(homes.map((home) => folderSize(home, seen)));
  return {
    autoClean: sharedPref('storageAutoClean') === true,
    projects,
    total: projects.reduce((sum, p) => sum + p.total, 0),
    clearable: projects.reduce((sum, p) => sum + p.clearable, 0),
    places: { saved, skills, app: app.reduce((a, b) => a + b, 0) },
  };
}

/* measured once for every window that asks at the same time, and kept a little: the card opens at once when it is
   opened again, and a walk of every project's folder never runs twice side by side */
const KEEP = 30_000;
/** @type {{ key: string, at: number, value: Awaited<ReturnType<typeof measure>> } | null} */
let kept = null;
/** @type {Map<string, ReturnType<typeof measure>>} */
const measuring = new Map();

/** What OpenFilm takes on disk (see measure). `fresh`: measured again now (after a clear). */
export async function storage({ fresh = false } = {}) {
  const root = libraryRoot();
  const saved = savedRoot();
  const key = JSON.stringify([studioHomeDir(), sharedHome(), root, saved]);
  if (!fresh && kept?.key === key && Date.now() - kept.at < KEEP) return kept.value;
  if (fresh && measuring.has(key)) await measuring.get(key);
  let run = measuring.get(key);
  if (!run) {
    run = measure(root, saved)
      .then((value) => {
        kept = { key, at: Date.now(), value };
        return value;
      })
      .finally(() => {
        measuring.delete(key);
      });
    measuring.set(key, run);
  }
  return run;
}
