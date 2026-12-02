import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('separate ASR workers wait in order and recover from exits and cancellation', { timeout: 15000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-test-queue-'));
  const url = new URL('./local-asr-queue.mjs', import.meta.url);
  const script = `
    import { waitForLocalAsr } from ${JSON.stringify(url.href)};
    await waitForLocalAsr(() => process.send('waiting'), process.argv[1]);
    process.send('started');
    process.on('message', code => process.exit(code));
  `;
  const workers = [];
  t.after(async () => {
    for (const { child, exited } of workers) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
    await rm(dir, { recursive: true, force: true });
  });
  function start() {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, dir], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const worker = { child, exited: once(child, 'exit'), message: () => once(child, 'message').then(([value]) => value) };
    workers.push(worker);
    return worker;
  }
  const first = start();
  assert.equal(await first.message(), 'started');
  const second = start();
  assert.equal(await second.message(), 'waiting');
  const cancelled = start();
  assert.equal(await cancelled.message(), 'waiting');
  const last = start();
  assert.equal(await last.message(), 'waiting');
  cancelled.child.kill();
  await cancelled.exited;
  const next = second.message();
  const final = last.message();
  first.child.kill('SIGKILL');
  await first.exited;
  assert.equal(await next, 'started');
  second.child.send(1);
  assert.equal((await second.exited)[0], 1);
  assert.equal(await final, 'started');
  last.child.send(0);
  assert.equal((await last.exited)[0], 0);
});
