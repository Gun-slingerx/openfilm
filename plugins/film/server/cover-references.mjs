/** Shared image references. Originals are immutable; project attachments are independent copies. */
import { mkdir, readFile, readdir, writeFile, rename, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sharedHome } from 'openfilm/kernel/locations';
const exec = promisify(execFile);
const home = () => join(sharedHome(), 'cover-references');
const valid = id => { if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('无效的参考封面'); return id; };
async function atomic(path, value) { const temp = `${path}.${randomUUID()}.tmp`; await writeFile(temp, JSON.stringify(value)); await rename(temp, path); }
export async function listReferences() {
  await mkdir(home(), { recursive: true });
  const files = await readdir(home());
  const items = await Promise.all(files.filter(n => /^[a-f0-9]{64}\.json$/.test(n)).map(async n => JSON.parse(await readFile(join(home(), n), 'utf8'))));
  return items.sort((a,b) => b.created - a.created);
}
export async function reference(id) { return JSON.parse(await readFile(join(home(), valid(id) + '.json'), 'utf8')); }
export async function referenceImage(id, kind = 'thumb') {
  await reference(id);
  return readFile(join(home(), `${valid(id)}.${kind === 'full' ? 'full' : 'thumb'}.jpg`));
}
export async function importReference({ name, category = '', source = '本机导入', data }) {
  if (typeof data !== 'string' || data.length > 14 * 1024 * 1024) throw new Error('图片不能超过 10 MB');
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('图片不能超过 10 MB');
  let ext;
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ext = 'png';
  else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ext = 'jpg';
  else if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') ext = 'webp';
  else throw new Error('仅支持 PNG、JPEG、WebP 图片');
  const id = createHash('sha256').update(bytes).digest('hex');
  await mkdir(home(), { recursive: true });
  const existing = await reference(id).catch(() => null);
  if (existing) return existing;
  const original = join(home(), `${id}.${ext}`);
  await writeFile(original, bytes);
  const { stdout } = await exec('ffprobe', ['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','json',original], { timeout: 15000 });
  const shape = JSON.parse(stdout).streams?.[0];
  if (!shape?.width || !shape?.height || shape.width * shape.height > 40_000_000) throw new Error('图片尺寸无效或超过 4000 万像素');
  for (const [kind, size] of [['thumb',360],['full',1600]]) {
    const temp = join(home(), `${id}.${randomUUID()}.${kind}.jpg`);
    await exec('ffmpeg', ['-v','error','-y','-i',original,'-frames:v','1','-vf',`scale=w='min(${size},iw)':h='min(${size},ih)':force_original_aspect_ratio=decrease`,'-q:v','2',temp], { timeout: 30000 });
    await rename(temp, join(home(), `${id}.${kind}.jpg`));
  }
  const item = { id, name: String(name || '未命名封面').slice(0,100), category: String(category).slice(0,60), source: String(source).slice(0,80), favorite: false, created: Date.now(), width: shape.width, height: shape.height };
  await atomic(join(home(), `${id}.json`), item);
  return item;
}
export async function patchReference(id, patch) {
  const item = await reference(id);
  for (const key of ['name','category']) if (typeof patch[key] === 'string') item[key] = patch[key].trim().slice(0,100);
  if (typeof patch.favorite === 'boolean') item.favorite = patch.favorite;
  await atomic(join(home(), `${id}.json`), item);
  return item;
}
export async function attachReferences(root, ids) {
  if (!Array.isArray(ids) || ids.length > 3 || new Set(ids).size !== ids.length) throw new Error('最多选择 3 张不同的参考封面');
  const dir = join(root, 'assets', 'cover-references');
  await mkdir(dir, { recursive: true });
  const items = [];
  for (const id of ids) {
    const item = await reference(id);
    const path = `assets/cover-references/${valid(id)}.jpg`;
    await copyFile(join(home(), `${id}.full.jpg`), join(root, path));
    items.push({ ...item, path });
  }
  return items;
}
