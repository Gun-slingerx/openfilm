import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { createTimeline, conversationTimeline, readTimelines } from '../../film/server/timelines.mjs';

test('native conversation activity protects its own timeline, not another conversation', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-delete-scope-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'].map(n => `OPENFILM_${n}`);
  const before = new Map(names.map(n => [n, process.env[n]]));
  for (const n of names) process.env[n] = join(scratch, n);
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'DeleteScope');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
    const project = await openProject(root);
    await conversationTimeline(root, 'main', 'zhao');
    const created = await createTimeline(root, { revision: (await readTimelines(root)).revision, name: '待删除时间线' }, 'main');
    studio = await startStudio({ editorDir: process.env.OPENFILM_TEST_EDITOR_DIR, port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => {
      window.__zhaoBusy = true;
      window.openfilmHost = { version: 1, name: 'Test', conversations: {
        get: () => ({ current: 'zhao', sessions: [{ id: 'zhu', title: '祝哥', state: 'running' }, { id: 'zhao', title: '赵姐', ...(window.__zhaoBusy ? { state: 'running' } : {}) }] }),
        subscribe: () => () => {},
      } };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const tabs = page.locator('[data-timeline-tabs]');
    await tabs.getByRole('button', { name: '管理时间线', exact: true }).click();
    const remove = tabs.getByRole('button', { name: '待删除时间线', exact: true }).locator('..').getByRole('button', { name: '删除', exact: true });
    await remove.click();
    await tabs.getByRole('alert').filter({ hasText: '该时间线所属对话' }).waitFor();
    assert.ok(!(await readTimelines(root)).timelines.find(t => t.id === created.created.id).deleted);
    await page.evaluate(() => { window.__zhaoBusy = false; });
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await tabs.getByRole('tab', { name: '待删除时间线', exact: true }).waitFor({ state: 'detached' });
    assert.equal((await readTimelines(root)).timelines.find(t => t.id === created.created.id).deleted, true);
    assert.equal(await tabs.getByRole('button', { name: '删除', exact: true }).isDisabled(), true, 'last timeline remains protected');
    await tabs.getByText('时间线回收站', {exact:false}).click();
    await tabs.getByRole('button', {name:'恢复：待删除时间线'}).click();
    await tabs.getByRole('tab', {name:'待删除时间线',exact:true}).waitFor();
    assert.equal((await readTimelines(root)).timelines.find(t => t.id === created.created.id).deleted, false);
  } finally {
    await browser?.close(); await studio?.close();
    for (const [n, value] of before) { if (value === undefined) delete process.env[n]; else process.env[n] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
