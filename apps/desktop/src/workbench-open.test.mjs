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
      confirm: async message => {
        if (message.includes('AI 自动包装')) return false;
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
