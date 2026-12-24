// Desktop-owned recycle bin. The renderer submits opaque record keys, never paths.
// A session moves between two lists in one atomic write. Its turns stay in place.
import { Worker, parentPort, workerData } from 'node:worker_threads';
import * as fs from 'node:fs';
import { join, resolve, dirname, basename, relative, sep } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { conversationFiles } from './chat-store.mjs';

export const retention = 7 * 24 * 3600_000;
const timelineId = /^(main|tl-[a-f0-9]{32})$/;
const order = (id) => /^order-/.test(id || '');
const safe = (v, why = '索引异常，已暂停操作') => {
  if (!v) throw Error(why);
};
const stat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
const inside = (root, p) => p === root || p.startsWith(root + sep);
function physical(root, p) {
  safe(inside(root, p) && fs.realpathSync(root) === root, '项目路径发生变化');
  let at = root;
  for (const part of relative(root, p).split(sep)) {
    at = join(at, part);
    const s = stat(at);
    if (!s) break;
    safe(!s.isSymbolicLink() && s.dev === stat(root).dev, '检测到链接或挂载目录，已保护');
  }
  return p;
}
function json(file, fallback) {
  const s = stat(file);
  if (!s) return fallback;
  safe(s.isFile());
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function write(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  try {
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function state(root) {
  const chat = physical(root, join(root, '.openfilm/chat/sessions.json'));
  const idx = physical(root, join(root, '.openfilm/timelines.json'));
  const c = json(chat, { version: 1, sessions: [] }),
    t = json(idx, { version: 1, revision: 0, timelines: [] });
  c.recycled ??= [];
  safe(c.version === 1 && t.version === 1 && Number.isSafeInteger(t.revision) && Array.isArray(t.timelines));
  safe(Array.isArray(c.sessions) && Array.isArray(c.recycled));
  const ids = new Set();
  for (const x of [...c.sessions, ...c.recycled.map((r) => r.session)]) {
    safe(typeof x.id === 'string' && /^[\w:-]{1,160}$/.test(x.id) && !ids.has(x.id));
    ids.add(x.id);
  }
  for (const x of c.recycled)
    safe(
      Number.isSafeInteger(x.deletedAt) &&
        x.deletedAt > 0 &&
        Array.isArray(x.ids) &&
        x.ids.every((id) => timelineId.test(id))
    );
  const seen = new Set();
  for (const x of t.timelines) {
    safe(typeof x.id === 'string' && timelineId.test(x.id) && !seen.has(x.id) && typeof x.name === 'string');
    seen.add(x.id);
  }
  if (stat(idx)) safe(seen.has('main') && t.timelines.some((x) => !x.deleted));
  return { chat, idx, c, t };
}
const scope = (root, id) => (id === 'main' ? root : join(root, 'timelines', id));
function linkedOrder(root, x) {
  return order(x.conversation) || !!stat(physical(root, join(scope(root, x.id), '.openfilm/delivery.json')));
}
export function trashChat(root, id, now = Date.now()) {
  const { chat, c, t } = state(root);
  const position = c.sessions.findIndex((s) => s.id === id);
  safe(position >= 0, '对话已经变化，请刷新');
  const group = t.timelines.filter((x) => x.conversation === id && !x.deleted);
  safe(!order(id) && !group.some((x) => linkedOrder(root, x)), '工作台订单状态未确认，请先归档');
  const [session] = c.sessions.splice(position, 1);
  if (c.restoredIds) c.restoredIds = c.restoredIds.filter((x) => x !== id);
  c.recycled.push({ session, position, ids: group.map((x) => x.id), deletedAt: now });
  if (c.last === id) c.last = null;
  write(chat, c);
  return { ok: true, failed: [], trashed: [], recycled: true };
}
function entries(root, now, firstSeen) {
  const { c, t } = state(root);
  const rows = c.recycled.map((r) => ({
    type: 'chat',
    id: r.session.id,
    name: r.session.title || '新对话',
    ids: r.ids,
    at: r.deletedAt,
    pending: r.purging === true,
  }));
  for (const x of t.timelines)
    if (x.deleted === true) {
      if (x.deletedAt == null) x.deletedAt = firstSeen[JSON.stringify([root, x.id])] ??= now;
      safe(Number.isSafeInteger(x.deletedAt) && x.deletedAt > 0);
      rows.push({
        type: 'timeline',
        id: x.id,
        name: x.name,
        ids: [x.id],
        at: x.deletedAt,
        pending: x.purging === true,
        parent: x.conversation,
      });
    }

  return rows;
}
const key = (p, r) => JSON.stringify([p.id, r.type, r.id, r.at]);
function walk(root, visit, ignore = () => false) {
  const stack = [root];
  while (stack.length) {
    const at = stack.pop();
    if (ignore(at)) continue;
    const s = stat(at);
    if (!s) continue;
    if (s.isDirectory()) {
      safe(s.dev === stat(root).dev, '跨磁盘目录已保护');
      for (const f of fs.readdirSync(at)) stack.push(join(at, f));
    } else visit(at, s);
  }
}
function size(root, row) {
  const seen = new Set();
  let bytes = 0;
  const add = (p, s) => {
    if (s?.isFile() && !seen.has(s.ino)) {
      seen.add(s.ino);
      bytes += s.size;
    }
  };
  for (const id of row.ids) if (id !== 'main') walk(physical(root, scope(root, id)), add);
  if (row.type === 'chat') {
    for (const sub of ['chat/turns', 'logs', 'logs/images', 'refs', 'chat/agent'])
      physical(root, join(root, '.openfilm', sub));
    for (const p of conversationFiles(root, row.id)) add(p, stat(p));
  }
  return bytes;
}
function guard(root, row) {
  const { c, t } = state(root);
  const group = t.timelines.filter((x) => row.ids.includes(x.id));
  if (order(row.parent) || order(row.id) || group.some((x) => linkedOrder(root, x))) return '工作台订单状态未确认';
  if (row.ids.includes('main')) return '项目主时间线受保护，请恢复后归档';
  if (row.type === 'chat' && t.timelines.some((x) => x.deleted && x.conversation === row.id))
    return '请先处理该对话中独立删除的时间线';
  if (
    row.type === 'chat' &&
    (t.timelines.some((x) => x.conversation === row.id && !row.ids.includes(x.id)) ||
      group.some((x) => x.conversation !== row.id || x.deleted))
  )
    return '时间线归属已变化，已保护';
  if (row.type === 'timeline' && c.recycled.some((r) => r.ids.includes(row.id))) return '所属对话仍在回收站，已保护';
  if (!row.pending && group.some((x) => !stat(physical(root, join(scope(root, x.id), 'film.html')))?.isFile()))
    return '工程文件缺失，已保护';
  if (!row.pending && (group.length !== row.ids.length || group.some((x) => !stat(scope(root, x.id))?.isDirectory())))
    return '目录缺失，已保护';
  return '';
}
function restore(root, row) {
  const { chat, idx, c, t } = state(root);
  safe(!row.pending, '正在清理，不能恢复');
  const id = row.type === 'chat' ? row.id : row.parent;
  const i = c.recycled.findIndex((x) => x.session.id === id);
  let session;
  if (i >= 0) {
    const [record] = c.recycled.splice(i, 1);
    safe(!record.purging);
    session = record.session;
    c.restoredIds = [...new Set([...(c.restoredIds ?? []), session.id])];
    if (c.sessions.some((x) => x.title && x.title === session.title)) session.title += '（已恢复）';
    c.sessions.splice(record.position, 0, session);
    write(chat, c);
  }
  if (row.type === 'timeline') {
    const x = t.timelines.find((x) => x.id === row.id);
    safe(x?.deleted && !x.purging);
    if (t.timelines.some((y) => !y.deleted && y.conversation === x.conversation && y.name === x.name))
      x.name = x.name.slice(0, 72) + '（已恢复）';
    x.deleted = false;
    delete x.deletedAt;
    if (t.timelines.some((y) => y !== x && !y.deleted && y.conversation === x.conversation && y.current))
      x.current = false;
    t.revision++;
    write(idx, t);
  }
  return session;
}

// Never recursively remove a timeline. Unknown files, imported media, shared
// links and unique historical media stay at their original paths.
function plan(root, row, projects) {
  const { t } = state(root);
  const targets = row.ids.map((id) => physical(root, scope(root, id)));
  const files = new Map(),
    dirs = new Set(),
    assets = new Map();
  let kept = 0;
  const include = (p, s) => {
    if (!s?.isFile() || s.nlink !== 1) {
      kept += s?.size || 0;
      return;
    }
    files.set(p, s);
    for (let at = dirname(p); inside(join(root, 'timelines'), at) && at !== join(root, 'timelines'); at = dirname(at))
      dirs.add(at);
  };
  for (const x of t.timelines)
    if (row.ids.includes(x.id)) {
      safe(row.type === 'chat' ? x.conversation === row.id && !x.deleted : x.deleted === true);
    }
  if (row.type === 'chat') {
    for (const sub of ['chat/turns', 'logs', 'logs/images', 'refs', 'chat/agent'])
      physical(root, join(root, '.openfilm', sub));
    for (const p of conversationFiles(root, row.id)) {
      physical(root, p);
      if (/\.(json|jsonl)$/.test(p)) include(p, stat(p));
    }
  }
  const history = [],
    copies = new Map();
  for (const dir of targets) {
    walk(dir, (p, s) => {
      const rel = relative(dir, p).split(sep).join('/');
      if (!s.isFile() || s.nlink !== 1) {
        kept += s.size;
        return;
      }
      if (rel.startsWith('assets/')) {
        kept += s.size;
        if (s.size > 0) assets.set(s.size, [...(assets.get(s.size) || []), [p, s]]);
      } else if (/^\.openfilm\/history\/media\/[a-f0-9]{64}$/.test(rel)) history.push([p, s]);
      else if (
        rel === 'film.html' ||
        /^\.openfilm\/(?:logs\/[^/]+\.jsonl$|history\/(?:objects\/|refs\/|logs\/|HEAD$|index$|config$|openfilm\.json$)|cache\/(?:previews|waveforms|thumbnails)\/|(?:id|opened|canvas\.json|document-view\.json)$)/.test(
          rel
        )
      )
        include(p, s);
      else kept += s.size;
    });
  }
  // Only discard a history media blob if a durable original with identical
  // bytes remains. Do not trust the file name alone.
  for (const [p, s] of history) {
    const matches = assets.get(s.size) || [];
    const copy = matches.length && fileHash(p) === basename(p) && matches.find(([a]) => fileHash(a) === basename(p));
    if (copy) {
      copies.set(p, copy);
      include(p, s);
    } else kept += s.size;
  }
  if (targets.length) {
    for (const proj of projects) {
      safe(!proj.missing, '有工程离线，无法确认素材引用');
      const base = proj.path;
      walk(
        base,
        (p, s) => {
          if (s.isSymbolicLink()) {
            const dest = resolve(dirname(p), fs.readlinkSync(p));
            safe(!targets.some((a) => inside(a, dest)), '其他工程仍在引用');
            try {
              const resolved = fs.realpathSync.native(p);
              safe(!targets.some((a) => inside(a, resolved)), '其他工程仍在引用');
            } catch (e) {
              if (e.code !== 'ENOENT') throw e;
            }
          } else if (s.isFile() && /\.(?:html?|json|js|mjs|css|xml|vtt|svg)$/i.test(p)) {
            if (['timelines.json', 'sessions.json'].includes(basename(p)) && inside(join(root, '.openfilm'), p)) return;
            safe(s.size <= 32 * 1024 * 1024, '引用文件过大，暂缓清理');
            const text = fs.readFileSync(p, 'utf8');
            if (p === join(root, '.openfilm/media.json')) {
              const media = JSON.parse(text);
              for (const [k, v] of Object.entries(media.files))
                if (!row.ids.includes(k.split('/')[1]))
                  safe(!row.ids.some((id) => JSON.stringify(v).includes(id)), '素材库仍在引用');
            } else safe(!row.ids.some((id) => text.includes(id)), '其他工程或时间线仍在引用');
          }
        },
        (p) =>
          targets.some((a) => inside(a, p)) ||
          (['logs', 'chat', 'history', 'cache'].includes(basename(p)) && basename(dirname(p)) === '.openfilm') ||
          basename(p) === 'venv'
      );
    }
  }
  return { files, dirs, kept, copies };
}
function fileHash(p) {
  const h = createHash('sha256'),
    buf = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(p, 'r');
  try {
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)); ) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}
// Expensive walks and media hashing run off the Electron main thread. The
// worker is read-only. Revalidate ownership and activity before committing.
if (workerData?.cutflowRecyclePlan === true) parentPort.postMessage(plan(...workerData.args));
function scan(...args) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { cutflowRecyclePlan: true, args },
      execArgv: [],
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(Error('引用检查中断')));
  });
}
async function purge(root, row, projects, active, commit) {
  const reason = guard(root, row);
  safe(!reason, reason);
  const before = JSON.stringify(state(root));
  const { files, dirs, kept, copies } = await scan(root, row, projects);
  safe(!(await active()), '正在使用，请稍后重试');
  return commit((until) => {
    safe(before === JSON.stringify(state(root)) && !guard(root, row), '工程发生变化，请重试');
    const { c, t, chat, idx } = state(root);
    const isChat = row.type === 'chat';
    const record = isChat ? c.recycled.find((x) => x.session.id === row.id) : t.timelines.find((x) => x.id === row.id);
    safe(
      record && (record.deletedAt === row.at || (!isChat && record.deleted && record.deletedAt == null)),
      '记录已变化'
    );
    const media = physical(root, join(root, '.openfilm/media.json'));
    const index = json(media, null);
    if (index) safe(index.files && typeof index.files === 'object' && !Array.isArray(index.files));
    // A crash after this commit leaves a resumable operation, never an apparently
    // recoverable item with only part of its files. Recompute all paths on retry.
    record.purging = true;
    if (isChat) write(chat, c);
    else {
      t.revision++;
      write(idx, t);
    }
    let bytes = 0;
    for (const [p, s] of files) {
      safe(Date.now() < until - 5000, '清理超时，稍后继续');
      const last = stat(physical(root, p));
      safe(
        last?.isFile() && last.nlink === 1 && last.ino === s.ino && last.mtimeMs === s.mtimeMs && last.size === s.size,
        '文件变化，暂停清理'
      );
      if (copies.has(p)) {
        const [original, saved] = copies.get(p);
        const current = stat(physical(root, original));
        safe(
          current?.isFile() &&
            current.ino === saved.ino &&
            current.size === saved.size &&
            current.ctimeMs === saved.ctimeMs,
          '素材副本变化，暂停清理'
        );
      }
      fs.unlinkSync(p);
      bytes += s.size;
    }
    for (const p of [...dirs].sort((a, b) => b.length - a.length)) {
      if (stat(physical(root, p))?.isDirectory() && !fs.readdirSync(p).length) fs.rmdirSync(p);
    }
    safe(Date.now() < until - 5000, '清理超时，稍后继续');
    if (index && row.ids.length) {
      let updated = false;
      for (const k of Object.keys(index.files)) {
        const parts = k.split('/');
        if (parts[0] === 'timelines' && row.ids.includes(parts[1]) && !parts.includes('..') && !stat(join(root, k))) {
          delete index.files[k];
          updated = true;
        }
      }
      if (updated) write(media, index);
    }
    if (row.ids.length) {
      t.timelines = t.timelines.filter((x) => !row.ids.includes(x.id));
      t.revision++;
      write(idx, t);
    }
    if (isChat) {
      c.recycled = c.recycled.filter((x) => x !== record);
      write(chat, c);
    }
    return { bytes, kept };
  });
}

export function recycleManager({
  data,
  catalog,
  busy,
  commit = (_project, run) => run(Infinity),
  changed = () => {},
  clock = Date.now,
}) {
  const file = join(data, 'recycle-settings.json');
  let queue = Promise.resolve();
  async function run({ action = 'list', keys = [], auto, notify } = {}) {
    const pref = json(file, { auto: true, notify: true, history: [] });
    if (action === 'settings') {
      if (typeof auto === 'boolean') pref.auto = auto;
      if (typeof notify === 'boolean') pref.notify = notify;
      write(file, pref);
    }
    const now = clock();
    if (action === 'sweep' && !pref.auto) return { count: 0 };
    const projects = await catalog();
    pref.firstSeen ??= {};
    const known = Object.keys(pref.firstSeen).length;
    const expiredOnly = action === 'sweep' || action === 'check';
    const errors = [],
      results = [];
    function list(withSizes) {
      const rows = [];
      for (const p of projects) {
        if (p.missing) continue;
        try {
          for (const r of entries(p.path, now, pref.firstSeen)) {
            if (!withSizes && expiredOnly && now < r.at + retention) continue;
            rows.push({
              ...r,
              project: p.name,
              projectId: p.id,
              key: key(p, r),
              expires: r.at + retention,
              bytes: withSizes ? size(p.path, r) : 0,
              reason: guard(p.path, r),
            });
          }
        } catch (e) {
          errors.push(p.name + ' · ' + e.message);
        }
      }
      return rows;
    }
    if (['restore', 'purge', 'sweep', 'check'].includes(action)) {
      const selected = list(false).filter((r) => expiredOnly || keys.includes(r.key));
      selected.sort((a, b) => (a.type === b.type ? 0 : a.type === 'timeline' ? -1 : 1));
      for (const r of selected) {
        try {
          const p = projects.find((x) => x.id === r.projectId);
          safe(!(await busy(p, r)), '正在使用，请稍后重试');
          const row = entries(p.path, now, pref.firstSeen).find((x) => key(p, x) === r.key);
          safe(row, '记录已变化');
          if (action === 'restore') {
            const session = await commit(p, () => {
              const current = entries(p.path, now, pref.firstSeen).find((x) => key(p, x) === r.key);
              safe(current, '记录已变化');
              return restore(p.path, current);
            });
            changed(p, session);
            results.push({ bytes: 0, kept: 0 });
          } else {
            const result = await purge(
              p.path,
              row,
              projects,
              () => busy(p, row),
              (run) => commit(p, run)
            );
            results.push(result);
            changed(p);
          }
        } catch (e) {
          errors.push(r.name + ' · ' + e.message);
        }
      }
      if (selected.length) {
        pref.history.unshift({
          at: now,
          action,
          count: results.length,
          skipped: errors.length,
          bytes: results.reduce((n, r) => n + r.bytes, 0),
          kept: results.reduce((n, r) => n + r.kept, 0),
        });
        pref.history = pref.history.slice(0, 50);
        write(file, pref);
      }
    }
    const rows = action === 'sweep' ? [] : list(true);
    if (Object.keys(pref.firstSeen).length !== known) write(file, pref);
    return {
      auto: pref.auto,
      notify: pref.notify,
      history: pref.history,
      errors: [...new Set(errors)],
      count: results.length,
      rows,
    };
  }
  return (request) => {
    const next = queue.then(() => run(request));
    queue = next.catch(() => {});
    return next;
  };
}
