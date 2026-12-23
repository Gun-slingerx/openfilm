import { readFile, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { packs } from 'openfilm/kernel/speech-packs';

export async function soundPool(dir, pack, files) {
  const read = async (name) => JSON.parse(await readFile(join(dir, name), 'utf8'));
  const [index, favorites, entries] = await Promise.all([
    read('.cutflow-audio.json'),
    read('.cutflow-favorites.json').catch(() => []),
    readdir(dir, { withFileTypes: true }),
  ]);
  const available = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
  const pool = [];
  for (const id of new Set([...favorites, ...Object.keys(index)])) {
    const row = index[id],
      name = row?.file,
      duration = Number(row?.实测秒数);
    if (
      !available.has(name) ||
      basename(name) !== name ||
      !/[.](wav|m4a|mp3)$/i.test(name) ||
      !(duration >= 0.12 && duration <= 1.2)
    )
      continue;
    if (!packs[pack.sound][5].test(row.名称) || /人声|长音|转场|背景|搞笑男声/.test(row.名称)) continue;
    const key = 'library-' + id;
    files.set(key, join(dir, name));
    pool.push({ key, label: String(row.名称).slice(0, 24), duration });
    if (pool.length === 8) break;
  }
  return pool;
}
