import { mkdir, readFile, stat, writeFile, rename, copyFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { outerProject } from 'openfilm/kernel/project-folder';
import { revOf } from './film.mjs';

const running = new Map();
async function cached(folder, key) {
  try {
    const scan = JSON.parse(await readFile(join(folder, key + '.json'), 'utf8'));
    if (!['sheets', 'changes', 'levels'].every((k) => Array.isArray(scan[k]))) return null;
    for (const [i, s] of scan.sheets.entries())
      if (s.file !== key + '-' + i + '.jpg' || !(await stat(join(folder, s.file))).size) return null;
    return scan;
  } catch {
    return null;
  }
}
async function publish(folder, key, scan) {
  const dest = join(folder, key + '.json');
  const tmp = dest + '.' + randomUUID();
  await writeFile(tmp, JSON.stringify(scan));
  await rename(tmp, dest);
}

// Only share identical, already-authorized source files within a conversation.
// Revision tokens, transcripts and guard decisions stay local to each timeline.
export async function loadScan(root, folder, path, info, scope, build) {
  const file = await realpath(path);
  const stamp = await stat(file);

  const shared = /^[a-f0-9]{64}$/.test(scope ?? '')
    ? join(outerProject(root), '.openfilm', 'cache', 'analysis-shared', scope)
    : folder;
  const key = revOf(JSON.stringify(['scan5', scope, file, stamp.dev, stamp.ino, stamp.ctimeMs, info.stamp]));
  const local = await cached(folder, key);
  if (local) return { key, scan: local, hit: true };
  const job = join(shared, key);
  let task = running.get(job);
  const joined = !!task;
  if (!task) {
    task = (async () => {
      await mkdir(shared, { recursive: true });
      const existing = await cached(shared, key);
      if (existing) return { scan: existing, hit: true };
      const scan = await build(shared, key);
      const now = await stat(file);
      if (now.ctimeMs !== stamp.ctimeMs || now.size !== info.stamp[0] || now.mtimeMs !== info.stamp[1])
        throw Error('Media changed during analysis');
      await publish(shared, key, scan);
      return { scan, hit: false };
    })().finally(() => running.delete(job));
    running.set(job, task);
  }
  const { scan, hit } = await task;
  if (folder !== shared) {
    for (const sheet of scan.sheets) {
      const dest = join(folder, sheet.file);
      const tmp = dest + '.' + randomUUID();
      await copyFile(join(shared, sheet.file), tmp);
      await rename(tmp, dest);
    }
    await publish(folder, key, scan);
  }
  return { key, scan, hit: joined || hit };
}
