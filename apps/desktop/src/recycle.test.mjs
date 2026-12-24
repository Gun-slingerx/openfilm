import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { recycleManager, trashChat, retention } from './recycle.mjs';
import { readSessions, saveSessions, loadChat } from './chat-store.mjs';
import { updateTimeline } from '../../../plugins/film/server/timelines.mjs';

const id = 'tl-' + 'a'.repeat(32),
  second = 'tl-' + 'b'.repeat(32);
function put(p, x) {
  fs.mkdirSync(dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof x === 'string' ? x : JSON.stringify(x));
}
const read = (p) => JSON.parse(fs.readFileSync(p));
function setup(t) {
  const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'cf-bin-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const path = join(base, 'owner'),
    idx = join(path, '.openfilm/timelines.json');
  const dir = join(path, 'timelines', id);
  const list = [
    { id: 'main', name: 'main', conversation: 'main' },
    { id, name: 'clip', conversation: 'a' },
  ];
  put(idx, { version: 1, revision: 3, timelines: list });
  put(join(path, 'film.html'), 'original');
  put(join(dir, 'film.html'), 'generated');
  saveSessions(path, { sessions: [{ id: 'main' }, { id: 'a', title: 'hello', archived: true }], last: 'a' });
  put(join(path, '.openfilm/chat/turns/t.json'), { turn: { id: 't', sessionId: 'a' }, items: [] });
  const opt = { now: 10000, busy: false, projects: [{ path, id: 'p', name: 'P' }] };
  const create = () =>
    recycleManager({ data: base, catalog: async () => opt.projects, busy: async () => opt.busy, clock: () => opt.now });
  const manager = create();
  const act = async (action = 'list', rows) =>
    manager({ action, keys: (rows ?? (await manager()).rows).map((r) => r.key) });
  return { base, path, dir, idx, list, opt, manager, act, create };
}

test('deletion preserves chat and hidden archive state across late saves and restart', async (t) => {
  const { path, dir, act, create } = setup(t);
  const before = readSessions(path);
  trashChat(path, 'a', 10000);
  saveSessions(path, before);
  assert.deepEqual(readSessions(path).sessions, [{ id: 'main' }]);
  assert.equal(loadChat(path).turns.length, 0);
  const row = (await act()).rows[0];
  assert.deepEqual(row.ids, [id]);
  await create()({ action: 'restore', keys: [row.key] });
  assert.equal(loadChat(path).turns.length, 1);
  assert.deepEqual(readSessions(path).sessions, before.sessions);
  assert.equal(fs.readFileSync(join(dir, 'film.html'), 'utf8'), 'generated');
});
test('exact 168-hour threshold, busy deferral, clear only private data', async (t) => {
  const { path, dir, act, opt } = setup(t);
  put(join(dir, 'assets/source.mp4'), 'media');
  put(join(dir, '.openfilm/history/media/unique'), 'sole copy');
  const other = join(path, 'film.html');
  trashChat(path, 'a', opt.now);
  opt.now += retention - 1;
  assert.equal((await act('sweep')).count, 0);
  opt.now++;
  opt.busy = true;
  assert.equal((await act('sweep')).count, 0);
  opt.busy = false;
  const done = await act('sweep');
  assert.equal(done.count, 1, done.errors.join());
  assert.equal(fs.readFileSync(other, 'utf8'), 'original');
  assert.equal(fs.readFileSync(join(dir, 'assets/source.mp4'), 'utf8'), 'media');
  assert.ok(fs.existsSync(join(dir, '.openfilm/history/media/unique')));
  assert.ok(!fs.existsSync(join(dir, 'film.html')));
  assert.equal((await act()).rows.length, 0);
});
test('a legacy tombstone gets a full window, manual purge works with automation off', async (t) => {
  const { idx, list, manager, act, opt } = setup(t);
  list[1].deleted = true;
  put(idx, { version: 1, revision: 1, timelines: list });
  const row = (await act()).rows[0];
  assert.equal(row.at, opt.now);
  await manager({ action: 'settings', auto: false });
  opt.now += retention + 1;
  assert.equal((await act('sweep')).count, 0);
  assert.equal((await act('purge')).count, 1);
  assert.deepEqual(read(idx).timelines, [list[0]]);
});
test('ordinary timeline delete stamps once, restore clears timestamp and re-delete rejects old keys', async (t) => {
  const { path, idx, list, act } = setup(t);
  list[1].conversation = 'main';
  put(idx, { version: 1, revision: 3, timelines: list });
  await updateTimeline(path, id, { deleted: true, revision: 3 });
  const old = (await act()).rows;
  assert.ok(old[0].at >= Date.now() - 10000);
  assert.equal((await act('restore')).count, 1);
  assert.equal(read(idx).timelines[1].deletedAt, undefined);
  await new Promise((r) => setTimeout(r, 5));
  await updateTimeline(path, id, { deleted: true, revision: 5 });
  assert.equal((await act('purge', old)).count, 0);
});
test('deleting a parent never resets the independent child deadline, child recovery restores parent', async (t) => {
  const { path, idx, list, opt, act } = setup(t);
  list.push({ id: second, conversation: 'a', name: 'clip', deleted: true, deletedAt: 55 });
  put(idx, { version: 1, revision: 3, timelines: list });
  put(join(path, 'timelines', second, 'film.html'), 'x');
  trashChat(path, 'a', opt.now);
  const rows = (await act()).rows;
  assert.equal(rows.length, 2);
  assert.equal(rows[1].at, 55);
  assert.equal((await act('restore', [rows[1]])).count, 1);
  assert.equal(readSessions(path).sessions.length, 2);
  assert.equal(read(idx).timelines[2].name, 'clip（已恢复）');
});
test('root and order protected; no deletion of shared links', async (t) => {
  const { path, dir, act, opt, base } = setup(t);
  assert.throws(() => trashChat(path, 'order-bad'));
  trashChat(path, 'main');
  trashChat(path, 'a');
  const other = join(base, 'other');
  put(join(other, 'film.html'), '../owner/timelines/' + id + '/film.html');
  opt.projects.push({ id: 'q', path: other, name: 'other' });
  assert.equal((await act('purge')).count, 0);
  put(join(other, 'film.html'), 'clean');
  fs.symlinkSync(join(dir, 'film.html'), join(other, 'linked'));
  assert.equal((await act('purge')).count, 0);
  assert.ok(fs.existsSync(join(dir, 'film.html')));
});
test('untrusted directory and forged record cannot redirect purge', async (t) => {
  const { path, dir, act, manager } = setup(t);
  trashChat(path, 'a');
  const row = (await act()).rows[0];
  assert.equal((await manager({ action: 'purge', keys: ['../' + row.key] })).count, 0);
  fs.rmSync(dir, { recursive: true });
  fs.symlinkSync(path, dir);
  const result = await manager({ action: 'purge', keys: [row.key] });
  assert.equal(result.count, 0);
  assert.ok(result.errors.length);
  assert.equal(fs.readFileSync(join(path, 'film.html'), 'utf8'), 'original');
});
test('empty session, archive, batch, offline and idempotent restore', async (t) => {
  const { path, act, opt } = setup(t);
  saveSessions(path, { sessions: [{ id: 'x' }, { id: 'y' }, { id: 'archived', archived: true }] });
  for (const s of ['x', 'y']) trashChat(path, s, opt.now);
  const rows = (await act()).rows;
  assert.equal(rows.length, 2);
  assert.equal((await act('restore', rows)).count, 2);
  assert.equal((await act('restore', rows)).count, 0);
  assert.equal(readSessions(path).sessions.length, 3);
  opt.projects[0].missing = true;
  assert.equal((await act()).rows.length, 0);
});
test('an expired child can be cleared before its parent with auto disabled; unrelated broken links are safe', async (t) => {
  const { path, idx, list, opt, act, manager } = setup(t);
  list.push({ id: second, conversation: 'a', name: 'deleted', deleted: true, deletedAt: 55 });
  put(idx, { version: 1, revision: 3, timelines: list });
  put(join(path, 'timelines', second, 'film.html'), 'x');
  fs.symlinkSync(join(path, 'offline.mp4'), join(path, 'offline-link'));
  trashChat(path, 'a', opt.now);
  await manager({ action: 'settings', auto: false });
  opt.now += retention;
  const done = await act('check');
  assert.equal(done.count, 2, done.errors.join());
  assert.equal(done.rows.length, 0);
  assert.ok(fs.lstatSync(join(path, 'offline-link')).isSymbolicLink());
});
test('late saves cannot drop a restored chat and malformed records never take another timeline', async (t) => {
  const { path, opt, act } = setup(t);
  trashChat(path, 'a', opt.now);
  const stale = readSessions(path);
  await act('restore');
  saveSessions(path, stale);
  assert.ok(readSessions(path).sessions.find((s) => s.id === 'a'));
  saveSessions(path, { sessions: [...readSessions(path).sessions, { id: 'evil' }] });
  trashChat(path, 'evil', opt.now);
  const file = join(path, '.openfilm/chat/sessions.json');
  const c = read(file);
  c.recycled[0].ids = [id];
  put(file, c);
  assert.equal((await act('purge')).count, 0);
  assert.equal(fs.readFileSync(join(path, 'timelines', id, 'film.html'), 'utf8'), 'generated');
});
test('offline catalog and malformed indexes fail closed, legacy first seen never edits project on list', async (t) => {
  const { path, opt, idx, list, act, create } = setup(t);
  list[1].deleted = true;
  put(idx, { version: 1, revision: 2, timelines: list });
  const original = fs.readFileSync(idx);
  const first = (await act()).rows[0];
  opt.now += retention;
  assert.equal((await create()()).rows[0].at, first.at);
  assert.deepEqual(fs.readFileSync(idx), original);
  opt.projects.push({ id: 'other', name: 'other', missing: true });
  assert.equal((await act('sweep')).count, 0);
  put(idx, '{');
  assert.ok((await act()).errors.length);
  assert.equal(fs.readFileSync(idx, 'utf8'), '{');
  assert.equal(fs.readFileSync(join(path, 'film.html'), 'utf8'), 'original');
});
test('confirm activity again after planning; resume a purge after a crash without offering partial recovery', async (t) => {
  const { path, base, opt, act, dir } = setup(t);
  trashChat(path, 'a', opt.now);
  const key = (await act()).rows[0].key;
  let checks = 0;
  const busy = recycleManager({ data: base, catalog: async () => opt.projects, busy: async () => ++checks === 2 });
  assert.equal((await busy({ action: 'purge', keys: [key] })).count, 0);
  assert.ok(fs.existsSync(join(dir, 'film.html')));
  const file = join(path, '.openfilm/chat/sessions.json'),
    c = read(file);
  c.recycled[0].purging = true;
  put(file, c);
  fs.unlinkSync(join(dir, 'film.html'));
  assert.equal((await act('restore')).count, 0);
  assert.equal((await act('purge')).count, 1);
});

test('real Studio activity and timeline reservation serialize restore against editor writes', async (t) => {
  const { openProject } = await import('openfilm/kernel/server/projects');
  const { startStudio } = await import('openfilm/server');
  const { base, path, idx, opt } = setup(t);
  for (const suffix of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR']) {
    const key = 'OPENFILM_' + suffix,
      previous = process.env[key];
    process.env[key] = join(base, suffix);
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const project = await openProject(path);
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  async function api(url, body) {
    const res = await fetch(studio.origin + url, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const value = await res.json();
    assert.equal(res.status, 200, value.error);
    return value;
  }
  const route = '/api/plugins/film/projects/' + project.id + '/recycle-index';
  const manager = recycleManager({
    data: base,
    catalog: async () => (await api('/api/projects?all=1')).projects,
    busy: async () => (await api('/api/storage/activity')).busy,
    commit: async (p, write) => {
      const hold = await api(route, {});
      assert.ok(hold.token);
      try {
        await assert.rejects(updateTimeline(path, id, { name: 'overlap', revision: read(idx).revision }), /回收站/);
        return write(hold.until);
      } finally {
        await api(route, { release: hold.token });
      }
    },
  });
  trashChat(path, 'a', opt.now);
  const key = (await manager()).rows[0].key;
  const result = await manager({ action: 'restore', keys: [key] });
  assert.equal(result.count, 1, result.errors.join());
  await updateTimeline(path, id, { name: 'saved', revision: read(idx).revision });
  assert.equal(read(idx).timelines[1].name, 'saved');
});

test('only a verified duplicate of a retained original can leave history; orders cannot enter trash', async (t) => {
  const { path, dir, act } = setup(t);
  saveSessions(path, { sessions: [...readSessions(path).sessions, { id: 'order-' + 'a'.repeat(32) }] });
  assert.throws(() => trashChat(path, 'order-' + 'a'.repeat(32)), /工作台/);
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update('source').digest('hex');
  const original = join(dir, 'assets/video.mp4'),
    copy = join(dir, '.openfilm/history/media', hash),
    unique = join(dir, '.openfilm/history/media', 'b'.repeat(64));
  put(original, 'source');
  put(copy, 'source');
  put(unique, 'unique');
  trashChat(path, 'a');
  assert.equal((await act('purge')).count, 1);
  assert.ok(!fs.existsSync(copy));
  assert.equal(fs.readFileSync(original, 'utf8'), 'source');
  assert.equal(fs.readFileSync(unique, 'utf8'), 'unique');
});
