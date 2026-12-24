import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timelineTools } from './timeline-tools.mjs';

const cliPath = fileURLToPath(new URL('../../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
const id = n => 'tl-' + String(n).padStart(32, '0');
const owner = process.cwd();
const path = n => join(owner, 'timelines', id(n));

async function fixture(t, historyError) {
  const items = [1, 2, 3, 4, 5].map(n => ({
    name: '时间线 0' + n, id: id(n), conversation: n === 4 ? 'other' : 'chat', deleted: n === 5,
  }));
  const versions = [], records = [];
  const rev = new Map();
  const api = async (url, method) => {
    if (url.endsWith('/timelines')) return { active: id(1), owner, timelines: items };
    if (url.endsWith('/history/save')) {
      assert.equal(method, 'POST');
      if (historyError) throw Object.assign(Error(historyError), { code: historyError });
      versions.push(url.split('/')[3]);
      return { commit: 'saved' };
    }
    if (url.endsWith('/history?limit=1')) return { status: { head: 'existing', changes: null } };
    const n = items.findIndex(item => url.includes(item.id)) + 1;
    assert.ok(n);
    if (url.endsWith('/document')) return { project: { id: 'doc' + n, path: path(n) } };
    if (url.endsWith('/film')) return { rev: rev.get(n) ?? 'old', value: { tracks: [{ clips: [{ src: n + '.mp4' }] }] } };
    assert.fail(url);
  };
  const broker = await timelineTools({ studioApi: api, cwd: path(1), conversation: 'chat', record: r => records.push(r) });
  t.after(() => broker.close());
  const begin = (fixedTarget = false) => broker.begin({ sessionId: 'chat', fixedTarget, turn: { document: { id: 'doc1', path: path(1) } } });
  begin();
  const [port, secret] = broker.env.CUTFLOW_TIMELINE_SESSION.split(':');
  const call = async (action, data = {}) => {
    const res = await fetch('http://127.0.0.1:' + port, {
      method: 'POST', headers: { authorization: 'Bearer ' + secret }, body: JSON.stringify({ action, ...data }),
    });
    const result = await res.json();
    if (!res.ok) throw Error(result.error);
    return result;
  };
  const cli = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, [cliPath, ...args], {
    env: { ...process.env, ...broker.env, OPENFILM_NO_UPDATE_CHECK: '1' },
  })).stdout);
  return { broker, begin, cli, call, items, versions, records, rev };
}

test('one turn: CLI selects 01 then 03, saves separate versions and checks real changes', async t => {
  const { cli, call, items, rev, records, versions } = await fixture(t);
  const list = await cli('list-timelines');
  assert.deepEqual(list.timelines.map(item => item.id), [1, 2, 3].map(id));
  assert.deepEqual((await cli('inspect-timeline', '--id', id(3))).sources, ['3.mp4']);
  assert.deepEqual(versions, []);
  const first = await cli('bind-timeline', '--id', id(1));
  assert.equal((await cli('--binding', first.binding, 'verify-timeline')).changed, false);
  rev.set(1, 'new');
  assert.equal((await cli('--binding', first.binding, 'verify-timeline')).changed, true);
  items[1].current = true;
  const last = await cli('bind-timeline', '--id', id(3));
  await assert.rejects(cli('--binding', first.binding, 'verify-timeline'), /已变更/);
  await assert.rejects(call('acquire'), /已变更/);
  const { cwd, lease } = await call('acquire', { binding: last.binding });
  assert.equal(cwd, path(3));
  await assert.rejects(call('bind-timeline', { id: id(1) }), /仍在执行/);
  await call('release', { lease });
  rev.set(3, 'new');
  assert.equal((await cli('--binding', last.binding, 'verify-timeline')).changed, true);
  await call('bind-timeline', { id: id(1) });
  assert.deepEqual(versions, ['doc1', 'doc3']);
  assert.deepEqual(records.filter(r => r.changed).map(r => r.id), [id(1), id(3)]);
});

test('scope excludes deleted, foreign, invented and manually locked targets and expires across turns', async t => {
  const { broker, begin, call, items, versions } = await fixture(t);
  for (const key of [id(4), id(5), '../other', id(10)]) {
    await assert.rejects(call('bind-timeline', { id: key }), /本轮对话/);
  }
  assert.deepEqual(versions, []);
  await assert.rejects(call('acquire'), /已变更/);
  const { binding } = await call('bind-timeline', { id: id(3) });
  items[2].deleted = true;
  await assert.rejects(call('acquire', { binding }), /本轮对话/);
  broker.end();
  await assert.rejects(call('list-timelines'), /已结束/);
  begin(true);
  await assert.rejects(call('acquire', { binding }), /已变更/);
  const initial = await call('acquire');
  assert.equal(initial.cwd, path(1));
  await call('release', { lease: initial.lease });
  await assert.rejects(call('bind-timeline', { id: id(2) }), /本轮对话/);
  await assert.rejects(call('acquire'), /已变更/);
});

test('a clean timeline reuses the previous version, other history failures block binding', async t => {
  const clean = await fixture(t, 'nothing');
  await clean.call('bind-timeline', { id: id(1) });
  assert.equal(clean.records[0].commit, 'existing');
  const failed = await fixture(t, 'lost');
  await assert.rejects(failed.call('bind-timeline', { id: id(1) }), /lost/);
  assert.equal(failed.broker.target, undefined);
});

test('changing only subtitle contents is visible to verification', async t => {
  let text = 'WEBVTT';
  const studioApi = async url => {
    if (url.endsWith('/timelines')) return { owner, active: id(1), timelines: [{ id: id(1), conversation: 'chat' }] };
    if (url.endsWith('/document')) return { project: { path: path(1), id: 'p' } };
    if (url.endsWith('/film')) return { rev: 'same', value: { tracks: [{ captions: { src: 'captions/a.vtt' } }] } };
    if (url === '/api/plugins/film/projects/p/caption-tracks/file?src=captions%2Fa.vtt') return { text };
    if (url.endsWith('/history/save')) return { commit: 'saved' };
    assert.fail(url);
  };
  const broker = await timelineTools({ studioApi, cwd: path(1), conversation: 'chat' });
  t.after(() => broker.close());
  broker.begin({ sessionId: 'chat', turn: { document: { id: 'p', path: path(1) } } });
  const cli = async (...args) => JSON.parse((await promisify(execFile)(process.execPath, [cliPath, ...args], {
    env: { ...process.env, ...broker.env, OPENFILM_NO_UPDATE_CHECK: '1' },
  })).stdout);
  const { binding } = await cli('bind-timeline', '--id', id(1));
  text += '\n\n00:00:00.000 --> 00:00:01.000\n测试';
  const result = await cli('--binding', binding, 'verify-timeline');
  assert.equal(result.changed, true);
  assert.equal(result.cues, 1);
});

test('preparation is conversation scoped, cannot bind, and repair budgets are per target', async t => {
  const {broker,call,versions} = await fixture(t);
  broker.begin({agent:'deepseek',sessionId:'chat',turn:{document:{id:'doc1',path:path(1)}}});
  for (const ids of [[id(4)],[id(5)],[id(1),id(1)],[]]) await assert.rejects(call('prepare-timelines',{ids}));
  const batch = await call('prepare-timelines',{ids:[id(3),id(1)]});
  assert.deepEqual(batch.targets.map(v=>v.id),[id(3),id(1)]);
  assert.deepEqual(versions,[]);
  assert.equal(broker.target,undefined);
  await call('release',{lease:batch.lease});
  const {binding} = await call('bind-timeline',{id:id(1)});
  for (const limit of [false,false,false,true]) {
    const job = await call('acquire',{binding,command:'edit-plan'});
    assert.equal(job.limit,limit);
    await call('release',{lease:job.lease,applied:!limit});
  }
  const next = await call('bind-timeline',{id:id(3)});
  assert.equal((await call('acquire',{binding:next.binding,command:'edit-plan'})).limit,false);
});

test('media preparation has bounded concurrency, preserves result order and isolates failures', async () => {
  const {prepareQueue} = await import('../../../packages/openfilm/src/prepare-timelines.mjs');
  let live = 0, peak = 0;
  const results = await prepareQueue([1,2,3].map(id=>({id,cwd:id})), async n => {
    peak = Math.max(peak,++live);
    await new Promise(resolve=>setTimeout(resolve,n===1 ? 25 : 1));
    live--;
    if (n===2) throw Error('unavailable');
    return {ok:true};
  },10);
  assert.equal(peak,2);
  assert.deepEqual(results.map(x=>[x.id,x.ok]),[[1,true],[2,false],[3,true]]);
});

test('time accounting counts overlapping tools once', async () => {
  const {editMetrics} = await import('./edit-metrics.mjs');
  const metrics = editMetrics(0);
  for(const [toolCallId,status,at] of [['a','pending',10],['a','in_progress',15],['b','in_progress',20],['b','completed',40],['a','failed',50]])
    metrics.note({toolCallId,status},at);
  assert.deepEqual(metrics.end(100),{elapsedMs:100,firstEventMs:10,tools:2,failed:1,toolMs:40,otherMs:60});
});
