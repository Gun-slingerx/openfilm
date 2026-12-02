import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject, listProjects } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('timeline tabs create, switch, rename, duplicate and preserve the original film', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-timeline-ui-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Timelines');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets/card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#345678"/></svg>');
    const original = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 5] }] }] });
    await writeFile(join(root, 'film.html'), original);
    const project = await openProject(root);
    await writeFile(join(root, '.openfilm/document-view.json'), JSON.stringify({ timeMs: 1500 }));
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const tabs = page.locator('[data-timeline-tabs]');
    await tabs.getByRole('tab', { name: '时间线 01', exact: true }).waitFor();
    // Persist actual DOM identity, not just the same text after a full page remount.
    await page.evaluate(() => {
      window.__timelineChrome = document.querySelector('[data-titlebar]');
      window.__timelineShell = document.querySelector('.workspace-shell');
    });
    const initialPreview = page.frames().find((frame) => /\/film\.html/.test(frame.url()) && !/film-host=0/.test(frame.url()));
    if (initialPreview) await initialPreview.waitForFunction(() => [...document.querySelectorAll('img')].some((image) => image.complete && image.naturalWidth > 0));
    await page.evaluate(() => {
      window.__openingScreens = 0;
      window.__openingObserver = new MutationObserver(() => {
        if (document.querySelector('.workspace-shell[role="status"]')) window.__openingScreens++;
      });
      window.__openingObserver.observe(document.body, { subtree: true, childList: true });
    });
    await tabs.getByRole('button', { name: '新增时间线', exact: true }).click();
    await page.waitForURL((url) => !url.pathname.endsWith(project.id));
    assert.equal(JSON.parse(await readFile(join(root, '.openfilm/document-view.json'), 'utf8')).timeMs, 1500, 'playhead restored from disk and saved at switch');
    await tabs.getByRole('tab', { name: '时间线 02', exact: true }).waitFor();
    assert.equal(await tabs.getByRole('tab', { name: '时间线 02', exact: true }).getAttribute('aria-selected'), 'true');
    assert.equal((await listProjects()).length, 1, 'internal document handles do not become library projects');
    await page.waitForFunction(() => !document.documentElement.dataset.documentSwitch);
    assert.ok(await page.evaluate(() => window.__timelineChrome === document.querySelector('[data-titlebar]') && window.__timelineChrome.isConnected), 'top bar stays mounted');
    assert.ok(await page.evaluate(() => window.__timelineShell === document.querySelector('.workspace-shell')), 'workspace shell stays mounted');

    const bId = new URL(page.url()).pathname.split('/').at(-1);
    await tabs.getByRole('button', { name: '管理时间线', exact: true }).click();
    await tabs.getByRole('textbox', { name: '时间线名称' }).fill('短版');
    await tabs.getByRole('button', { name: '重命名', exact: true }).click();
    await tabs.getByRole('tab', { name: '短版', exact: true }).waitFor();
    await tabs.getByRole('tab', { name: '时间线 01', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith(project.id));
    await tabs.getByRole('button', { name: '管理时间线', exact: true }).click();
    await tabs.getByRole('button', { name: '复制当前时间线', exact: true }).click();
    await page.waitForURL((url) => !url.pathname.endsWith(project.id) && !url.pathname.endsWith(bId));
    await tabs.getByRole('tab', { name: '时间线 01 副本', exact: true }).waitFor();
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    const copyId = new URL(page.url()).pathname.split('/').at(-1);
    await page.locator('[data-block-id]').first().click({ position: { x: 20, y: 10 } });
    await page.keyboard.press('Shift+E');
    await page.locator('[data-block-disabled="1"]').waitFor();
    await tabs.getByRole('tab', { name: '时间线 01', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith(project.id));
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-block-disabled="1"]').count(), 0, 'source timeline has its own edit state');
    await tabs.getByRole('tab', { name: '时间线 01 副本', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith(copyId));
    await page.locator('[data-block-disabled="1"]').waitFor();
    await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+z`);
    await page.locator('[data-block-disabled="1"]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-workspace-timeline]').count(), 1, 'one active editor');
    assert.equal(await readFile(join(root, 'film.html'), 'utf8'), original);
    // A failed prefetch must leave the current route, document and preview in place.
    await page.waitForFunction(() => !document.documentElement.dataset.documentSwitch);
    await page.route(`**/api/projects/${bId}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'test target unavailable' }) }));
    await tabs.getByRole('tab', { name: '短版', exact: true }).click();
    await tabs.getByRole('alert').waitFor();
    assert.ok(new URL(page.url()).pathname.endsWith(copyId));
    assert.equal(await page.locator('[data-workspace-timeline]').count(), 1);
    await page.unroute(`**/api/projects/${bId}`);
    // Hold the next preview response: the compositor must keep the previous picture,
    // rather than exposing the new editor's empty/black loading state.
    const picture = await page.locator('[data-viewer-picture]').first().boundingBox();
    assert.ok(picture);
    const sample = { x: Math.round(picture.x + picture.width / 2), y: Math.round(picture.y + picture.height / 2), width: 8, height: 8 };
    await page.mouse.move(10, 10);
    const beforePicture = await page.screenshot({ clip: sample });
    const index = JSON.parse(await readFile(join(root, '.openfilm/timelines.json'), 'utf8'));
    const emptyFolder = index.timelines.find((entry) => entry.name === '短版').id;
    let releasePreview, previewRequested;
    const heldPreview = new Promise((resolve) => { releasePreview = resolve; });
    const requested = new Promise((resolve) => { previewRequested = resolve; });
    const previewRoute = new RegExp(`/timelines/${emptyFolder}/film\\.html`);
    await page.route(previewRoute, async (route) => { previewRequested(); await heldPreview; await route.continue(); });
    let requestTimer;
    try {
      await tabs.getByRole('tab', { name: '短版', exact: true }).click();
      await Promise.race([requested, new Promise((_, reject) => { requestTimer = setTimeout(() => reject(new Error('No target preview requested')), 10_000); })]);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.documentSwitch), 'true');
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement, '::view-transition-new(root)').opacity), '1', 'workspace stays visible while preview loads');
      assert.deepEqual(await page.screenshot({ clip: sample }), beforePicture, 'old picture retained while next preview loads');
    } finally { clearTimeout(requestTimer); releasePreview(); }
    await page.waitForFunction(() => !document.documentElement.dataset.documentSwitch);
    await page.unroute(previewRoute);
    await tabs.getByRole('tab', { name: '时间线 01 副本', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith(copyId));
    await page.waitForFunction(() => !document.documentElement.dataset.documentSwitch);
    // Repeated switches stay in one shell and release every previous editor.
    for (let n = 0; n < 3; n++) {
      for (const [name, id] of [['短版', bId], ['时间线 01 副本', copyId]]) {
        const started = Date.now();
        await tabs.getByRole('tab', { name, exact: true }).click();
        await page.waitForURL((url) => url.pathname.endsWith(id));
        await page.waitForFunction(() => !document.documentElement.dataset.documentSwitch);
        console.log('timeline handoff ms', Date.now() - started);
        assert.ok(Date.now() - started < 3000, 'ready previews do not wait for the timeout');
        assert.equal(await page.locator('[data-workspace-timeline]').count(), 1);
        assert.ok(await page.evaluate(() => window.__timelineChrome === document.querySelector('[data-titlebar]')));
        assert.ok(await page.locator('iframe[title="film"]').count() <= 2, 'preview frames do not accumulate');
      }
    }
    assert.equal(await page.evaluate(() => window.__openingScreens), 0, 'no full-page loading screen during document handoff');
    await page.evaluate(() => window.__openingObserver.disconnect());
    const liveFrame = page.frames().find((frame) => /\/film\.html/.test(frame.url()) && !/film-host=0/.test(frame.url()));
    assert.ok(liveFrame, 'active timeline has its own preview');
    await liveFrame.waitForFunction(() => [...document.querySelectorAll('img')].some((image) => image.complete && image.naturalWidth > 0));
    // Delete the legacy timeline from another scope. Reopening the library project
    // must select a live document, while delayed edits of the deleted one are refused.
    await tabs.getByRole('button', { name: '管理时间线', exact: true }).click();
    page.once('dialog', (dialog) => dialog.accept());
    await tabs.getByRole('button', { name: '时间线 01', exact: true }).locator('..').getByRole('button', { name: '删除', exact: true }).click();
    await tabs.getByRole('tab', { name: '时间线 01', exact: true }).waitFor({ state: 'detached' });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.waitForURL((url) => url.pathname.endsWith(bId));
    await tabs.getByRole('tab', { name: '短版', exact: true }).waitFor();
    await tabs.getByRole('button', { name: '管理时间线', exact: true }).click();
    await tabs.getByRole('button', { name: '恢复：时间线 01', exact: true }).click();
    await page.waitForURL((url) => url.pathname.endsWith(project.id));
    await tabs.getByRole('tab', { name: '时间线 01', exact: true }).waitFor();
    assert.equal(await readFile(join(root, 'film.html'), 'utf8'), original);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: '/tmp/openfilm-timelines-ui.png', fullPage: true });
    await page.close();
  } finally {
    await browser?.close(); await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
