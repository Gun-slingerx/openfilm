import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, lstat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { probeSource } from './nle.mjs';

/** Only a dispatched timeline with matching workspace membership can produce an order record.
 * @param {string} root @param {string} file @param {AbortSignal} signal */
export async function indexDelivery(root, file, signal) {
  const timelineId = basename(root);
  if (!/^tl-[a-f0-9]{32}$/.test(timelineId) || basename(dirname(root)) !== 'timelines' || !/\.mp4$/i.test(file)) return;
  const marker = join(root, '.openfilm', 'delivery.json');
  const meta = JSON.parse(await readFile(marker, 'utf8').catch(e => {
    if (e.code === 'ENOENT') return '{}';
    throw e;
  }));
  if (!/^order-[a-f0-9]{32}$/.test(meta.conversation)) return;
  const index = JSON.parse(await readFile(join(dirname(dirname(root)), '.openfilm', 'timelines.json'), 'utf8'));
  if (!index.timelines.some(/** @param {{id:string, conversation:string, deleted?:boolean}} t */
    t => t.id === timelineId && !t.deleted && t.conversation === meta.conversation)) return;
  const before = await lstat(file);
  if (!before.isFile() || !before.size) throw Error('Invalid export');
  const { duration } = await probeSource(file);
  if (!duration) throw Error('Missing export duration');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, {signal})) hash.update(chunk);
  const after = await lstat(file);
  if (after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw Error('Export changed');
  const record = {
    schema: 1, orderId: meta.conversation.slice(6), ...(meta.orderNo ? {orderNo: meta.orderNo} : {}),
    timelineId, exportId: randomUUID(), fileName: basename(file), exportTime: new Date().toISOString(),
    fileSize: before.size, duration, sha256: hash.digest('hex'),
  };
  const folder = join(dirname(file), 'cutflow-index');
  await mkdir(folder, {recursive:true});
  if (!(await lstat(folder)).isDirectory()) throw Error('Invalid index directory');
  const path = join(folder, 'export-' + record.exportId + '.json');
  const part = path + '.tmp';
  try {
    await writeFile(part, JSON.stringify(record, null, 2), {flag:'wx', mode:0o600, signal});
    signal.throwIfAborted();
    await rename(part, path);
  } finally {
    await rm(part, {force:true});
  }
  return path;
}
