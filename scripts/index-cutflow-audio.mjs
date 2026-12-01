// Apply the imported folders' metadata through Studio's catalog, preserving personal tags.
import { readFile } from 'node:fs/promises';
import { writeAtomic } from '../packages/openfilm/studio/server/atomic.mjs';
import { join } from 'node:path';
import { running } from '../packages/openfilm/studio/client.mjs';
import { libraryRoot } from '../packages/openfilm/studio/server/saved.mjs';
import { assetCatalog, editAssets } from '../packages/openfilm/studio/server/asset-library.mjs';

const offline = process.argv.includes('--isolated');
if (offline && !process.env.OPENFILM_SAVED) throw new Error('An isolated Saved folder is required');
const studio = offline ? null : await running();
if (!offline && !studio) throw new Error('Open the target Studio before indexing.');
async function request(path, body, method = body ? 'PATCH' : 'GET') {
  const res = await fetch(studio.origin + '/api/saved/' + path, {
    method, headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error('Studio catalog request failed: ' + res.status);
  return res.json();
}
const root = await libraryRoot();
const { items } = offline ? await assetCatalog() : await request('catalog');
const groups = new Map();
for (const dir of ['剪映音效', '剪映音乐']) {
  const entries = JSON.parse(await readFile(join(root, dir, '.cutflow-audio.json'), 'utf8'));
  if (!offline) {
    const listing = await request('files?at=' + encodeURIComponent('saved/' + dir));
    const paths = new Set(listing.files.map(f => f.path));
    if (Object.values(entries).some(r => !paths.has('saved/' + dir + '/' + r.file))) throw new Error('Studio library differs from import folder');
  }
  const seedFile = join(root, dir, '.cutflow-favorites.json');
  const seeded = new Set(JSON.parse(await readFile(seedFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '[]';
    throw error;
  })));
  for (const [sha, row] of Object.entries(entries)) {
    const path = 'saved/' + dir + '/' + row.file;
    const category = '剪映分类·' + (row['主分类'] || '待试听');
    const stale = (items[path]?.tags ?? []).filter(tag => tag.startsWith('剪映分类·') && tag !== category);
    if (stale.length) {
      const body = { paths: [path], tags: { remove: stale } };
      if (offline) await editAssets(body);
      else await request('meta', body);
    }
    if (!offline && row['原标签']?.split('、').includes('剪映收藏') && !seeded.has(sha)) {
      await request('star', { path, on: true }, 'PUT');
      seeded.add(sha);
      await writeAtomic(seedFile, JSON.stringify([...seeded]));
    }
    const tags = [category, row['原标签'], row['曲风'], row['情绪'], row['适用场景'], row['人声'], row['作者'], row.file.startsWith(row['名称'] + ' [') ? '' : row['名称']]
      .filter(Boolean).flatMap(x => x.split('、')).map(x => x.trim().replace(/\s+/g, ' ').slice(0, 40)).filter(Boolean);
    for (const tag of new Set(tags)) {
      if (items[path]?.tags?.includes(tag)) continue;
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(path);
    }
  }
}
for (const [tag, paths] of groups) {
  const body = { paths, tags: { add: [tag] } };
  if (offline) await editAssets(body);
  else await request('meta', body);
}
console.log('Updated tag groups:', groups.size);
