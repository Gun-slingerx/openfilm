import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from './server.mjs';

test('idle quit protects agents in unlisted child timelines', async () => {
  const home = await mkdtemp(join(tmpdir(), 'of-quit-agent-'));
  const previous = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  let folders = [join(home, 'project/timelines/tl-child')];
  let studio;
  try {
    studio = await startStudio({ port: 0, stays: true, openBrowser: () => {}, working: () => folders });
    const quit = () => fetch(studio.origin + '/api/quit', { method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify({ whenIdle: true }) });
    const busy = await quit();
    assert.equal(busy.status, 409);
    assert.equal((await busy.json()).code, 'agent-busy');
    assert.equal((await fetch(studio.origin + '/api/health')).status, 200);
    folders = [];
    assert.equal((await quit()).status, 423, 'idle desktop-owned studio stays alive');
  } finally {
    await studio?.close();
    if (previous === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
});
