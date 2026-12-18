// @ts-check
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { mediaRoles, roleState, sharePath } from './timeline-roles.mjs';
import { roleOf } from '../../src/timeline-role.mjs';
export { recordRoles } from './timeline-roles.mjs';
import { FileError, listFiles, localFiles, mediaDocuments, kindOf } from './files.mjs';

// Sound deduplication is a display concern only.
const digests = new Map();
/** @param {string} path */
async function soundIdentity(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > 2 * 1024 * 1024) return;
    const key = [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join(':');
    if (!digests.has(key)) {
      if (digests.size >= 512) digests.delete(digests.keys().next().value);
      digests.set(
        key,
        createHash('sha256')
          .update(await file.readFile())
          .digest('hex')
      );
    }
    return digests.get(key);
  } finally {
    await file.close();
  }
}

/** @param {string} root */
export async function timelineListing(root) {
  const listing = await listFiles(root);
  const captions = [];
  const folder = join(root, 'captions');
  if ((await lstat(folder).catch(() => null))?.isDirectory()) {
    for (const name of (await readdir(folder).catch(() => [])).sort()) {
      if (name.startsWith('.') || !/\.(vtt|srt|ass|ssa)$/i.test(name)) continue;
      const info = await lstat(join(folder, name)).catch(() => null);
      if (info?.isFile())
        captions.push({
          path: 'captions/' + name,
          kind: 'other',
          size: info.size,
          mtime: Math.round(info.mtimeMs),
        });
    }
  }
  // Only compare small local sounds with a size collision. Never read linked/NAS files for grouping.
  const sounds = listing.files.filter(
    (f) =>
      f.kind === 'audio' && f.size > 0 && f.size <= 2097152 && f.path.startsWith('assets/') && !listing.links[f.path]
  );
  const sizes = new Map();
  for (const f of sounds) sizes.set(f.size, (sizes.get(f.size) ?? 0) + 1);
  const links = Object.keys(listing.links);
  /** @type {Record<string,string>} */
  const identities = {};
  for (const f of sounds) {
    if (sizes.get(f.size) < 2 || links.some((p) => f.path.startsWith(p + '/'))) continue;
    const id = await soundIdentity(join(root, f.path)).catch(() => null);
    if (id) identities[f.path] = id;
  }
  // Shared clips use the same classification as their owning document.
  const { shared, hints } = await roleState(root);
  /** @type {Record<string, string>} */
  const owners = {};
  const roles = await mediaRoles(root).catch(() => ({}));
  for (const doc of await mediaDocuments(root)) {
    if (doc.folder === root || doc.deleted) continue;
    const prefix = relative(root, doc.folder).split(sep).join('/') + '/';
    if (!listing.files.some((file) => file.path.startsWith(prefix + 'assets/'))) continue;
    owners[prefix + 'assets/'] = doc.name || doc.folder.split(sep).pop() || '其他时间线';
    const child = await roleState(doc.folder).catch(() => ({ hints: {} }));
    for (const [path, hint] of Object.entries(child.hints)) hints[prefix + path] = hint;
    for (const [path, role] of Object.entries(await mediaRoles(doc.folder).catch(() => ({})))) {
      if (path.startsWith('assets/')) roles[prefix + path] = role;
    }
  }
  return {
    ...listing,
    timelineMedia: {
      captions,
      identities,
      roles,
      owners,
      hints,
      shared: shared.filter((path) => Object.keys(owners).some((prefix) => path.startsWith(prefix))),
    },
  };
}

/** Only a live clip or an explicit pin can bring a shared path into discovery.
 * Never add other files from its owner or match by basename.
 * @param {string} root @param {string[]} [active] */
export async function originalMedia(root, active = []) {
  const [listing, roles] = await Promise.all([localFiles(root), mediaRoles(root)]);
  const files = listing.files.filter(
    (f) => ['video', 'audio', 'image'].includes(f.kind) && !listing.links[f.path]?.missing
  );
  const originals = new Map();
  for (const f of files) {
    if (/(^|\/)fonts?\//i.test(f.path)) continue;
    const info = { ...f, name: f.path.split('/').pop() ?? '', link: listing.links[f.path] };
    if ((roles[f.path] ?? roleOf(info, false)) === 'original') originals.set(f.path, f);
  }
  const sources = new Set(originals.keys());
  const state = await roleState(root);
  active = [
    ...new Set([...active, ...state.shared.filter((path) => path.startsWith('../') || path.startsWith('timelines/'))]),
  ];
  const shared = active.filter((src) => src.startsWith('../') || src.startsWith('timelines/'));
  const docs = shared.length ? await mediaDocuments(root) : [];
  const byOwner = new Map();
  const indexed = new Map();
  for (const src of active) {
    const path = src.split(/[?#]/)[0].replace(/^\.\//, '');
    if (sources.has(path)) {
      sources.add(src);
      continue;
    }
    if (!['video', 'audio', 'image'].includes(kindOf(path))) continue;
    // Legacy film documents can have bare camera filenames. Allow shared
    // clips only when already in the film and owned by this conversation.
    let key = path,
      ownerRoles = roles;
    if (path.includes('/') || /[:\\]/.test(path)) {
      if (!path.startsWith('../') && !path.startsWith('timelines/')) continue;
      const abs = resolve(root, path);
      const owner = docs.find((d) => !d.deleted && d.folder !== root && abs.startsWith(join(d.folder, 'assets') + sep));
      if (!owner || relative(root, abs).split(sep).join('/') !== path) continue;
      key = relative(owner.folder, abs).split(sep).join('/');
      if (!byOwner.has(owner.folder)) {
        if (!(await lstat(owner.folder).catch(() => null))?.isDirectory()) continue;
        byOwner.set(owner.folder, await mediaRoles(owner.folder));
      }
      ownerRoles = byOwner.get(owner.folder);
      if (state.shared.includes(src)) {
        if (!indexed.has(owner.folder)) indexed.set(owner.folder, await localFiles(owner.folder));
        /** @type {Awaited<ReturnType<typeof localFiles>>} */
        const listing = indexed.get(owner.folder);
        const file = listing.files.find((f) => f.path === key);
        if (!file || listing.links[key]?.missing) continue;
        if (
          (ownerRoles[key] ?? roleOf({ ...file, name: /** @type {string} */ (key.split('/').pop()), link: listing.links[key] }, false)) ===
          'original'
        ) {
          originals.set(path, { ...file, path });
          sources.add(src);
        }
        continue;
      }
    }
    if (
      (ownerRoles[key] ?? roleOf({ path: key, name: key.split('/').pop() ?? '', kind: kindOf(key) }, false)) ===
      'original'
    )
      sources.add(src);
  }
  return { files: [...originals.values()], sources };
}

/** Import warmup already has the exact local video path. Avoid scanning the tree for each file.
 * @param {string} root @param {string} path */
export async function originalVideo(root, path) {
  const roles = await mediaRoles(root);
  return (roles[path] ?? roleOf({ path, name: path.split('/').pop() ?? '', kind: 'video' }, false)) === 'original';
}

/** Only pin a listed asset owned by a different live timeline in the same conversation.
 * @param {string} root @param {string} path @param {boolean} enabled */
export async function reuseMedia(root, path, enabled) {
  if (typeof path !== 'string' || typeof enabled !== 'boolean' || /[?#\\]/.test(path))
    throw new FileError('Invalid shared path', 400);
  const docs = await mediaDocuments(root);
  const owner = docs.find(
    (d) =>
      !d.deleted && d.folder !== root && path.startsWith(relative(root, d.folder).split(sep).join('/') + '/assets/')
  );
  if (!owner || !(await lstat(owner.folder).catch(() => null))?.isDirectory())
    throw new FileError('Source timeline unavailable', 404);
  const key = relative(owner.folder, resolve(root, path)).split(sep).join('/');
  const listing = await localFiles(owner.folder);
  if (
    !key.startsWith('assets/') ||
    relative(root, resolve(root, path)).split(sep).join('/') !== path ||
    !listing.files.some((f) => f.path === key) ||
    listing.links[key]?.missing
  )
    throw new FileError('Source unavailable', 404);
  await sharePath(root, path, enabled);
  return { path, enabled };
}
