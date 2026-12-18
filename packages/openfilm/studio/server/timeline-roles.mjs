import { readFile, mkdir, lstat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { writeAtomic } from './atomic.mjs';

import { outerProject } from '../../src/project-folder.mjs';
import { roleOf } from '../../src/timeline-role.mjs';
const writing = new Map();
async function metadata(root, name) {
  try {
    const data = JSON.parse(await readFile(join(root, '.openfilm', name), 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new SyntaxError('Invalid media metadata');
    return data;
  } catch (e) {
    if (e.code === 'ENOENT' || (name !== 'timeline-roles.json' && e instanceof SyntaxError)) return {};
    throw e;
  }
}

// One registry per document. A later manual choice overrides automatic detection.
export async function mediaRoles(root) {
  const [record, library, generated] = await Promise.all(
    ['timeline-roles.json', 'library-assets.json', 'media-made.json'].map((name) => metadata(root, name))
  );
  const related = new Set();
  for (const binding of Array.isArray(library.bindings) ? library.bindings : []) {
    const taken = binding?.taken;
    for (const path of [
      taken?.path,
      taken?.clip?.src,
      ...(Array.isArray(taken?.clips) ? taken.clips : []).map((c) => c?.clip?.src),
    ]) {
      if (typeof path === 'string') related.add(path.split('#')[0]);
    }
  }
  for (const old of Object.keys(record.retired ?? {})) related.delete(old);
  // Old projects may retain the generation record under the pre-rename path.
  // Resolve only live, indexed fingerprints. Never index or rewrite projects on open.
  if (generated.made && Object.keys(generated.made).length) {
    const outer = outerProject(root);
    const base = relative(outer, root).split(sep).join('/');
    const index = await metadata(outer, 'media.json').catch(() => ({}));
    for (const [fp, item] of Object.entries(generated.made)) {
      if (typeof item?.path !== 'string') continue;
      const entry = index.files?.[base ? base + '/' + item.path : item.path];
      if (!record.retired?.[item.path] && (!entry?.fp || entry.fp === fp)) related.add(item.path);
    }
    for (const [name, entry] of Object.entries(index.files ?? {})) {
      if (!entry?.fp || entry.gone || !Object.hasOwn(generated.made, entry.fp)) continue;
      const local = base ? (name.startsWith(base + '/') ? name.slice(base.length + 1) : '') : name;
      if (local.startsWith('assets/') && !record.retired?.[local]) related.add(local);
    }
  }
  return {
    ...Object.fromEntries([...related].map((path) => [path, 'related'])),
    ...record.automatic,
    ...record.manual,
  };
}

/** @returns {Promise<void>} */
export function recordRoles(root, paths, role = 'related', manual = false) {
  const local = paths.filter(
    (p) =>
      typeof p === 'string' &&
      /^assets\//.test(p) &&
      !p.split('/').some((part) => !part || part.startsWith('.') || part.includes('\\'))
  );
  if (!local.length) return Promise.resolve();
  return update(root, (record) => {
    const key = manual ? 'manual' : 'automatic';
    record[key] = { ...record[key], ...Object.fromEntries(local.map((path) => [path, role])) };
  });
}

/** @returns {Promise<{ shared: string[], hints: Record<string, string> }>} */
export async function roleState(root) {
  const record = await metadata(root, 'timeline-roles.json');
  return {
    shared: Array.isArray(record.shared) ? record.shared.filter((p) => typeof p === 'string') : [],
    hints: record.hints ?? {},
  };
}

export function sharePath(root, path, enabled) {
  return update(root, (record) => {
    const paths = new Set(record.shared ?? []);
    if (enabled) paths.add(path);
    else paths.delete(path);
    record.shared = [...paths];
  });
}

export function moveShared(root, where) {
  return update(root, (record) => {
    record.shared = [...new Set((record.shared ?? []).map(where))];
  });
}

// Carry manual choices and inferred roles, including individual children of a moved directory.
export async function moveRoles(root, files, where, roles) {
  const moved = files.filter((f) => where(f.path) !== f.path);
  if (!moved.length) return;
  await update(root, (record) => {
    for (const f of moved) {
      const old = f.path,
        path = where(old);
      const role = record.manual?.[old] ?? roles[old] ?? roleOf({ ...f, name: old.split('/').pop() }, false);
      const key = record.manual?.[old] ? 'manual' : 'automatic';
      const hint = record.hints?.[old] ?? old;
      for (const k of ['manual', 'automatic', 'hints']) {
        delete record[k]?.[old];
        delete record[k]?.[path];
      }
      (record[key] ??= {})[path] = role;
      (record.hints ??= {})[path] = hint;
      (record.retired ??= {})[old] = true;
      delete record.retired[path];
    }
  });
}

function update(root, change) {
  const next = (writing.get(root) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const dir = join(root, '.openfilm');
      await mkdir(dir, { recursive: true });
      if (!(await lstat(dir)).isDirectory()) throw Error('Invalid timeline metadata folder');
      const record = await metadata(root, 'timeline-roles.json');
      change(record);
      await writeAtomic(join(dir, 'timeline-roles.json'), JSON.stringify(record));
    });
  writing.set(root, next);
  return next.finally(() => {
    if (writing.get(root) === next) writing.delete(root);
  });
}
