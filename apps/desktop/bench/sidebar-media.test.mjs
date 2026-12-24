/** Exercise the built desktop shell in an isolated project library. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, prepare } from './app.mjs';

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cutflow-sidebar-')));
prepare(dir);
// Start on Home regardless of filesystem discovery order.
const state = join(dir, 'data/window.json');
writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state)), tabs: { tabs: [], active: -1 } }));
const originals = new Map();
for (const name of ['Active', 'Hidden', 'Keep']) {
  const root = join(dir, 'projects', name);
  mkdirSync(join(root, 'assets'), { recursive: true });
  const src = 'assets/' + name + '.svg';
  originals.set(join(root, src), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>');
  originals.set(
    join(root, 'film.html'),
    filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'clip', src, time: [0, 3] }] }] })
  );
}
for (const [file, data] of originals) writeFileSync(file, data);
const { saveSessions, saveTurn } = await import('../src/chat-store.mjs');
const active = join(dir, 'projects', 'Active');
const now = new Date().toISOString();
saveSessions(active, {
  last: 'active',
  sessions: [{ id: 'active', title: 'Active chat', turns: 1, createdAt: now, updatedAt: now }],
});
saveTurn(active, {
  turn: { id: 'local:hello', sessionId: 'active', prompt: 'Active', status: 'ready', createdAt: now, updatedAt: now },
  items: [],
});
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: ['--use-mock-keychain', DESKTOP],
  cwd: DESKTOP,
  env: {
    ...process.env,
    HOME: dir,
    OPENFILM_DESKTOP_FLAVOR: 'bench',
    OPENFILM_BENCH_DIR: dir,
    OPENFILM_SHARED_HOME: join(dir, 'home'),
  },
});
try {
  const until = async (fn) => {
    for (let i = 0; i < 200; i++) {
      const result = fn();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error('Desktop timeout');
  };
  const home = await until(() =>
    app
      .context()
      .pages()
      .find((p) => p.url().startsWith('http://127.0.0.1:'))
  );
  const { origin, key } = JSON.parse(readFileSync(join(dir, 'home/run.json')));
  const headers = { 'content-type': 'application/json', 'x-studio-key': key };
  const projects = async () => (await (await fetch(origin + '/api/projects', { headers })).json()).projects;
  const items = await projects();
  assert.equal(items.length, 3);
  const id = (name) => items.find((p) => p.name === name).id;
  const open = async (name) => {
    await home.evaluate(project => window.openfilmNative.tabs.open(project), id(name));
    return until(() =>
      app
        .context()
        .pages()
        .find((p) => p.url().includes('/projects/' + id(name)))
    );
  };
  const page = await open('Active');
  page.setDefaultTimeout(15000);
  const sidebar = (name) => page.locator('[data-navigation-project="' + id(name) + '"]');
  const line = (name) => page.locator('[data-rail-line="other:' + id(name) + '"]');
  const show = async () => {
    const trigger = page.locator('[data-project-sidebar-trigger]');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    const library = page.locator('button.openfilm-composer-tool:visible');
    if (!(await page.locator('[data-drawer-rail]').isVisible())) await library.click();
    const section = page.locator('[data-rail-section="other-projects"] > button').first();
    if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click();
    await line('Keep').waitFor();
  };
  await page.locator('[data-conversation-title="active"]').waitFor();
  await show();
  await line('Hidden').click();
  await page.locator('[data-media-path="assets/Hidden.svg"]').waitFor();
  await sidebar('Hidden').click({ button: 'right' });
  await page
    .getByText(/从列表中移除|Remove from list/i)
    .last()
    .click();
  await sidebar('Hidden').waitFor({ state: 'detached' });
  await line('Hidden').waitFor({ state: 'detached' });
  await page.locator('[data-media-path="assets/Active.svg"]').waitFor();
  assert.equal((await projects()).find((p) => p.id === id('Hidden')).offSidebar, true);
  await sidebar('Keep').waitFor();
  await page.reload();
  await show();
  assert.equal(await line('Hidden').count(), 0);
  assert.equal(await sidebar('Hidden').count(), 0);
  const other = await open('Hidden');
  await other.locator('[data-project-sidebar-trigger]').waitFor({ timeout: 15000 });
  await open('Active');
  await sidebar('Hidden').waitFor({ state: 'attached' });
  await line('Hidden').waitFor({ state: 'attached' });
  for (const [file, data] of originals) assert.equal(readFileSync(file, 'utf8'), data);
  console.log('PASS sidebar, media fallback, reload, reopen, all original files');
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
