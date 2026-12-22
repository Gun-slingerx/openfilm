import { join, basename } from 'node:path';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, writeFile, mkdtemp, lstat } from 'node:fs/promises';
import { readSessions, saveSessions } from './chat-store.mjs';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';

const valid = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const clean = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';

export async function deliveryProject(dir, job, api, select = false) {
  if (!valid(job.project) || !valid(job.id)) throw Error('Invalid order');
  const base = join(dir, 'Delivery');
  const owner = join(base, '工作台');
  const conversation = 'order-' + job.id;
  const timeline = 'tl-' + job.project;
  const root = join(owner, 'timelines', timeline);
  const legacy = join(base, job.project);
  const title = [clean(job.submitter) || '未署名', clean(job.title) || '未命名订单'].join('-');
  await mkdir(owner, { recursive: true });
  if ((await lstat(owner)).isSymbolicLink()) throw Error('Invalid workspace');
  const film = join(owner, 'film.html');
  if (!existsSync(film)) await writeFile(film, filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [] }), { flag: 'wx' });
  const parent = join(owner, 'timelines');
  await mkdir(parent, { recursive: true });
  if ((await lstat(parent)).isSymbolicLink()) throw Error('Invalid timelines');
  if (!existsSync(root)) {
    if (!existsSync(join(legacy, 'film.html'))) throw Error('Missing project');
    const stage = await mkdtemp(join(parent, '.order-'));
    try {
      // Keep earlier standalone projects intact. Never reuse a standalone Studio ID.
      await cp(legacy, stage, { recursive: true, mode: 2, filter: path => basename(path) !== '.openfilm' });
      await mkdir(join(stage, '.openfilm'));
      await writeFile(join(stage, '.openfilm', 'delivery.json'), JSON.stringify({ conversation, title, orderNo: job.orderNo }));
      await rename(stage, root);
    } finally { await rm(stage, { recursive: true, force: true }); }
  }
  const meta = JSON.parse(await readFile(join(root, '.openfilm', 'delivery.json'), 'utf8'));
  if (meta.conversation !== conversation) throw Error('Order mismatch');
  const { project } = await api('/api/projects', 'POST', { path: owner, create: false });
  await api('/api/plugins/film/projects/' + encodeURIComponent(project.id) + '/attach-delivery', 'POST',
    { conversation, timeline, select });
  const record = readSessions(owner);
  let session = record.sessions.find(s => s.id === conversation);
  const now = new Date().toISOString();
  if (!session) {
    session = { id: conversation, createdAt: now, updatedAt: now, turns: 0, hasTimeline: true, title: meta.title };
    record.sessions.unshift(session);
  }
  if (job.submitter && job.title) session.title = title;
  if (select) {
    session.archived = false;
    record.last = conversation;
  }
  saveSessions(owner, record);
  return { root, project, session };
}

/** Only the workbench conversation is a navigation target. The packaging folder stays private. */
export async function openDeliveryConversation(dir, job, api, announce, open) {
  const { project, session } = await deliveryProject(dir, job, api, true);
  announce(project, session);
  if (!await open({ projectId: project.id, sessionId: session.id })) throw Error('Cannot open order conversation');
}
