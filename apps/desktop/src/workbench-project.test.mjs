import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachDelivery, conversationTimeline, timelineRoot } from '../../../plugins/film/server/timelines.mjs';
import { readSessions } from './chat-store.mjs';
import { deliveryProject } from './workbench-project.mjs';
import { fingerprint } from './workbench-film.mjs';

test('one 工作台, per-order conversations and separate editable dispatch timelines', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cf-orders-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const root = join(dir, 'Delivery', '工作台');
  const api = (url, method, body) => {
    if (url === '/api/projects') {
      assert.equal(body.path, root);
      return { project: { path: root, id: 'studio' } };
    }
    assert.equal(url, '/api/plugins/film/projects/studio/attach-delivery');
    return attachDelivery(root, body.conversation, body.timeline, body.select);
  };
  const order = { id: 'a'.repeat(32), project: 'b'.repeat(32), submitter: '马哥', title: '测试三' };
  const second = { ...order, id: 'c'.repeat(32), project: 'd'.repeat(32) };
  const again = { ...order, project: 'e'.repeat(32) };
  for (const job of [order, second, again]) {
    const legacy = join(dir, 'Delivery', job.project);
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, 'film.html'), job.project);
    const result = await deliveryProject(dir, job, api);
    assert.equal(await fingerprint(result.root), await fingerprint(legacy));
    assert.equal(result.session.title, '马哥-测试三');
  }
  const entry = await deliveryProject(dir, again, api, true);
  await writeFile(join(entry.root, 'film.html'), 'user edit');
  await deliveryProject(dir, again, api, true);
  const { sessions, last } = readSessions(root);
  assert.equal(sessions.length, 2);
  assert.equal(last, 'order-' + order.id);
  const path = async id => timelineRoot(root, await conversationTimeline(root, 'main', 'order-' + id));
  assert.equal(await readFile(join(await path(order.id), 'film.html'), 'utf8'), 'user edit');
  assert.equal(await readFile(join(await path(second.id), 'film.html'), 'utf8'), second.project);
  await assert.rejects(deliveryProject(dir, { ...second, project: order.project }, api), /mismatch/);
});

test('repeated MP4 exports carry the dispatched order and timeline, without indexing other projects', async t => {
  const { createExports } = await import('../../../plugins/film/server/exports.mjs');
  const { assemble } = await import('./workbench-film.mjs');
  const { execFileSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const { readdir } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'cf-index-'));
  const queue = createExports();
  t.after(async () => {
    await queue.stopAll();
    await rm(dir, {recursive:true, force:true});
  });
  const job = {id:'1'.repeat(32), project:'2'.repeat(32), orderNo:'CF123', title:'demo'};
  const legacy = join(dir, 'Delivery', job.project);
  const owner = join(dir, 'Delivery', '工作台');
  const folder = join(dir, 'out');
  await mkdir(legacy, {recursive:true});
  await mkdir(folder);
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=90x160:d=0.5',
    '-f','lavfi','-i','sine=d=0.5','clip.mp4'], {cwd:legacy});
  await assemble(legacy, ['clip.mp4'], {head:0,tail:0,volume:100});
  const {root} = await deliveryProject(dir, job, (url, method, data) => url === '/api/projects'
    ? {project:{path:owner,id:'studio'}} : attachDelivery(owner,data.conversation,data.timeline,data.select));
  const {indexDelivery} = await import('../../../plugins/film/server/delivery-index.mjs');
  assert.equal(await indexDelivery(legacy, join(legacy,'clip.mp4'), new AbortController().signal), undefined);
  const [first, second] = queue.startAll({id:'test',name:'demo',path:root}, {
    folder, jobs:['first','second'].map(name => ({kind:'video',name,fps:10,hardware:false})),
  });
  const end = Date.now()+90000;
  while (queue.list('test').some(j => ['waiting','running'].includes(j.status)) && Date.now()<end)
    await new Promise(resolve => setTimeout(resolve,100));
  const files = queue.list('test').map(j => {
    assert.ok([first.id, second.id].includes(j.id));
    assert.equal(j.status,'done',j.error);
    return j.outputs[0];
  });
  const index = join(folder, 'cutflow-index');
  const names = await readdir(index);
  assert.equal(names.length,2);
  for (const name of names) {
    const row = JSON.parse(await readFile(join(index,name),'utf8'));
    assert.equal(name, 'export-'+row.exportId+'.json');
    assert.equal(row.orderId,job.id);
    assert.equal(row.orderNo,job.orderNo);
    assert.equal(row.timelineId,'tl-'+job.project);
    const path = join(folder,row.fileName);
    assert.ok(files.includes(path));
    const bytes = await readFile(path);
    assert.equal(row.fileSize,bytes.length);
    assert.equal(row.sha256,createHash('sha256').update(bytes).digest('hex'));
    assert.ok(row.duration>0);
  }
});
