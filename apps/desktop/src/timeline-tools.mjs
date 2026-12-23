import { createServer } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const validId = /^(main|tl-[0-9a-f]{32})$/;
const check = (ok, message) => { if (!ok) throw new Error(message); };

// One desktop agent process can serve several successive turns. Nothing selected here
// changes Studio's current document. Hold the binding for the lifetime of each CLI call.
export async function timelineTools({ studioApi, cwd, conversation, record = () => {}, changed = () => {} }) {
  let turn;
  const leases = new Map();
  const work = new Map();
  function acquire(cwd, pid, command) {
    idle();
    const lease = randomUUID();
    leases.set(lease, pid);
    if (!turn.mode) return { cwd, lease };
    const max = { fast: 1, standard: 2, detailed: 3 }[turn.mode];
    const applied = turn.applied.get(cwd) ?? 0;
    const write = command === 'edit-plan';
    if (write && [...work.values()].some(job => job.turn === turn && job.cwd === cwd && job.write)) {
      leases.delete(lease);
      throw Error('请等待上一份剪辑方案完成。');
    }
    work.set(lease, { turn, cwd, command, write, start: Date.now() });
    return { cwd, lease, mode: turn.mode, scope: turn.scope, localFailures: turn.localFailures.get(cwd) ?? 0, limit: applied >= 1 + max };
  }
  function idle() {
    // A cancelled CLI process may have died before its finally block ran.
    for (const [lease, pid] of leases) {
      if (!Number.isSafeInteger(pid) || pid <= 0) continue;
      try { process.kill(pid, 0); }
      catch (e) { if (e.code === 'ESRCH') { leases.delete(lease); work.delete(lease); } }
    }
    return leases.size === 0;
  }
  const secret = randomUUID();
  function begin(meta) {
    const doc = meta?.turn?.document;
    work.clear();
    turn = {
      mode: ['fast','standard','detailed'].includes(meta?.editMode) ? meta.editMode : null,
      scope: createHash('sha256').update(String(conversation)).digest('hex'), applied:new Map(), localFailures:new Map(),
      base: doc?.id && doc.path && resolve(doc.path) === resolve(cwd) && meta.sessionId === conversation
        ? '/api/plugins/film/projects/' + encodeURIComponent(doc.id) + '/timelines' : null,
      fixed: !!meta?.fixedTarget, snapshots: new Map(), binding: null,
    };
  }
  async function dispatch({ action, id, ids, binding, lease, pid, command, applied, outcome }) {
    if (action === 'release') {
      const job = work.get(lease);
      if (job && job.turn === turn) {
        if (applied === true && job.write) turn.applied.set(job.cwd,(turn.applied.get(job.cwd) ?? 0)+1);
        if (job.write && outcome === 'local-failed') turn.localFailures.set(job.cwd,(turn.localFailures.get(job.cwd) ?? 0)+1);
        if (job.write && applied) turn.localFailures.delete(job.cwd);
        record({action:'tool-time',command:job.command,...(outcome ? {outcome} : {}),ms:Date.now()-job.start,applied:applied === true});
      }
      work.delete(lease);
      leases.delete(lease);
      return {};
    }
    const t = turn;
    check(t, '当前编辑轮次已结束。');
    if (action === 'acquire' && !binding && !t.binding && !t.needsBinding) {
      // Legacy commands are confined to the initial folder. No selection follows the UI.
      return acquire(cwd, pid, command);
    }
    check(t.base && conversation, '本次对话没有可用的时间线。');
    // Once an agent attempts to select a target, even a failed bind must not
    // silently route a subsequent unqualified command to the starting folder.
    if (action === 'bind-timeline') t.needsBinding = true;
    if (action === 'acquire' || action === 'verify-timeline' || binding) {
      check(t.binding && binding === t.binding.handle, '编辑目标已变更，请使用最近一次绑定返回的 --binding。');
    }
    const index = await studioApi(t.base);
    const origin = index.timelines.find(item => item.id === index.active && !item.deleted);
    const folder = key => key === 'main' ? index.owner : join(index.owner, 'timelines', key);
    check(origin && validId.test(origin.id) && resolve(folder(origin.id)) === resolve(cwd)
      && (!origin.conversation || origin.conversation === conversation), '起始时间线已失效或不属于本对话。');
    const choices = index.timelines.filter(item => !item.deleted && validId.test(item.id)
      && (item.id === origin.id || (!t.fixed && item.conversation === conversation && origin.conversation === conversation)));
    check(t === turn, '编辑轮次已变更。');
    if (action === 'prepare-timelines') {
      check(t.mode && !t.fixed && !t.binding && !binding && idle(), '请在绑定前预处理本对话的时间线。');
      check(Array.isArray(ids) && ids.length > 0 && ids.length <= 24 && new Set(ids).size === ids.length &&
        ids.every(key => choices.some(item => item.id === key)), '预处理目标重复、过多或不在本轮对话内。');
      const targets = ids.map(id => ({id,cwd:folder(id)}));
      // Validate each canonical document through Studio before allowing cache writes.
      for (const target of targets) {
        const {project} = await studioApi(t.base + '/' + target.id + '/document');
        check(t === turn && project?.id && resolve(project.path) === resolve(target.cwd), '预处理目标已变更。');
      }
      return {...acquire(cwd,pid,action),targets};
    }
    if (action === 'list-timelines') return {
      initial: origin.id, bound: t.binding?.id ?? origin.id,
      timelines: choices.map(({ id, name }) => ({ id, name })),
    };
    if (action === 'verify-timeline' || action === 'acquire') id = t.binding.id;
    const item = choices.find(item => item.id === id);
    check(item, '时间线已删除、未找到或不在本轮对话内。');
    const path = folder(id);
    if (action === 'acquire') {
      check(t.binding.path === path, '时间线目录已变更。');
      return acquire(path, pid, command);
    }
    check(['inspect-timeline', 'bind-timeline', 'verify-timeline'].includes(action), '未知时间线操作。');
    const url = t.base + '/' + id;
    if (action !== 'inspect-timeline') check(idle(), '上一条命令仍在执行，请等待结束再绑定或核验。');
    const film = await studioApi(url + '/film');
    check(film.value || !film.text?.trim(), '无法读取该时间线，请先修复工程。');
    const tracks = film.value?.tracks ?? [];
    const clips = tracks.flatMap(track => track.clips ?? []);
    const summary = { id, name: item.name, rev: film.rev, tracks: tracks.length, clips: clips.length,
      sources: [...new Set(clips.map(c => c.src).filter(Boolean))].slice(0, 20),
      captions: tracks.map(track => track.captions?.src).filter(Boolean) };
    if (action === 'inspect-timeline') return summary;
    const { project } = await studioApi(url + '/document');
    check(project?.id && resolve(project.path) === resolve(path), '时间线目录不匹配。');
    const projectPath = '/projects/' + encodeURIComponent(project.id);
    const root = '/api' + projectPath;
    const hash = createHash('sha256').update(film.rev);
    let cues = 0;
    for (const src of summary.captions) {
      const { text } = await studioApi('/api/plugins/film' + projectPath + '/caption-tracks/file?src=' + encodeURIComponent(src));
      hash.update(text);
      cues += text.match(/-->/g)?.length ?? 0;
    }
    const digest = hash.digest('hex');
    const before = t.snapshots.get(id);
    check(t === turn, '编辑轮次已变更。');
    if (action === 'verify-timeline') {
      const result = { ...summary, cues, changed: digest !== before.digest, previousRev: before.rev };
      record({ action, ...result });
      return result;
    }
    if (!before) {
      let commit;
      try {
        ({ commit } = await studioApi(root + '/history/save', 'POST', { message: 'Agent 剪辑前 · ' + item.name }));
      } catch (error) {
        if (error.code !== 'nothing') throw error;
        const { status } = await studioApi(root + '/history?limit=1');
        check(status.head && !status.changes, '时间线已变更，请重新绑定。');
        commit = status.head;
      }
      t.snapshots.set(id, { rev: film.rev, digest, commit });
    }
    check(t === turn, '编辑轮次已变更。');
    t.binding = { id, path, handle: randomUUID() };
    changed();
    record({ action, id, name: item.name, rev: film.rev, commit: t.snapshots.get(id).commit });
    // Binding selects the destination. Its existing clips can include packaging.
    const { sources, ...destination } = summary;
    return { ...destination, projectId: project.id, cues, folder: path, binding: t.binding.handle };
  }

  // Serialize only target changes and lease registration, never the media work itself.
  let queue = Promise.resolve();
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    try {
      check(req.method === 'POST' && req.url === '/' && req.headers.authorization === 'Bearer ' + secret, '无效会话。');
      const current = turn;
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        check(body.length < 4096, '请求过长。');
      }
      const request = JSON.parse(body);
      const run = queue.then(() => {
        check(current === turn || request.action === 'release', '编辑轮次已变更。');
        return dispatch(request);
      });
      queue = run.catch(() => {});
      res.end(JSON.stringify(await run));
    } catch (error) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  server.unref();
  return {
    env: { CUTFLOW_TIMELINE_SESSION: server.address().port + ':' + secret },
    get target() { return turn?.binding?.path; },
    begin,
    end() { turn = null; },
    close() { turn = null; server.close(); server.closeAllConnections(); },
  };
}
