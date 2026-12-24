import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkbench } from './workbench.mjs';

for (const direct of [true, false]) {
  test(direct ? 'paired owner opens the order without prompting' : 'other requests require local consent', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'cf-open-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(join(dir, 'workbench-key.bin'), JSON.stringify({
      account: 'test', enabled: true, secret: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }));
    const project = 'a'.repeat(32);
    const calls = [];
    let poll;
    t.mock.method(globalThis, 'setInterval', fn => {
      poll ??= fn;
      return { unref() {} };
    });
    t.mock.method(globalThis, 'fetch', async (_, opts) => {
      const { action } = JSON.parse(opts.body);
      calls.push(action);
      const data = action === 'poll' ? { companyName: 'test', job: {
        id: 'test', project, state: 'modifying', attempt: 'one', directOpen: direct,
      } } : {};
      return Response.json({ ok: true, data });
    });
    createWorkbench({
      dir, storage: { decryptString: data => data.toString() },
      env: { OPENFILM_HOME: dir, OPENFILM_SKILLS: dir },
      confirm: async () => {
        calls.push('confirm');
        return false;
      },
      openOrder: async job => calls.push([job.id, job.project]),
    });
    poll();
    for (let i = 0; i < 100 && !calls.some(x => x === "opened" || x === "fail"); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.deepEqual(calls, direct ? ['poll', 'beat', ['test', project], 'opened'] : ['poll', 'confirm', 'fail']);
  });
}

test('packaging is opt-in per pairing and survives restart without prompts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-preference-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(join(dir, 'workbench-key.bin'), JSON.stringify({
    account: 'test', enabled: true, secret: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }));
  let poll;
  const sent = [], prompts = [];
  t.mock.method(globalThis, 'setInterval', fn => {
    poll = fn;
    return { unref() {} };
  });
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    const body = JSON.parse(opts.body);
    if (body.action === 'poll') sent.push(body.autoPackage);
    return Response.json({ ok: true, data: {} });
  });
  const agents = [{ id:'codex', name:'Codex', status:'ready' }, {
    id:'byok', name:'own', status:'ready', byok:{models:[{id:'flash',name:'Flash',baseUrl:'private'}]},
  }, { id:'claude', status:'off' }];
  const start = () => createWorkbench({
    agents: () => agents,
    dir, storage: { decryptString: data => data.toString(), encryptString: text => Buffer.from(text) },
    env: { OPENFILM_SHARED_HOME: dir, OPENFILM_SKILLS: join(import.meta.dirname, '../../../skills') },
    confirm: async message => { prompts.push(message); return true; },
  });
  const check = async (app, expected, configured = expected) => {
    assert.equal((await app('status')).autoPackage, configured);
    poll();
    for (let i = 0; i < 100 && (!sent.length || (await app('status')).busy); i++)
      await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(sent.splice(0), [expected]);
    assert.deepEqual(prompts, []);
  };
  const first = start();
  await check(first, false);
  await first('package-on');
  await check(first, true);
  const second = start();
  await check(second, true);
  const info = await second('automation');
  assert.equal(info.packageAI, 'codex');
  assert.deepEqual(info.choices.map(c => c.id), ['codex','byok:flash']);
  assert.ok(!JSON.stringify(info).includes('private'));
  await assert.rejects(second('package-ai:claude'));
  await second('package-ai:byok:flash');
  const third = start();
  assert.equal((await third('status')).packageAI, 'byok:flash');
  await check(third, true);
  agents.pop();
  agents.pop();
  await check(third, false, true);
  assert.equal((await third('status')).packageAI, 'byok:flash');
  await second('package-off');
  await check(start(), false);
  await second('unlink');
  assert.equal(prompts.length, 1);
  await assert.rejects(second('package-on'), /链接工作台/);
});
