import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { poolPath, rebasePoolPath } from '../../../packages/openfilm/studio/ui/src/lib/media-pool-identity.ts';

test('media identity rebases without conflating equal filenames', () => {
  assert.equal(poolPath('timelines/tl-a', '../../assets/a.png'), 'assets/a.png');
  assert.notEqual(poolPath('timelines/tl-a', 'assets/a.png'), poolPath('', 'assets/a.png'));
  assert.equal(rebasePoolPath('../../assets/a.png', 'timelines/tl-a', 'timelines/tl-b'), '../../assets/a.png');
  assert.equal(rebasePoolPath('assets/a.png', '', 'timelines/tl-a'), '../../assets/a.png');
});

test('switching sibling timelines retains media tile and thumbnail DOM', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-media-switch-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'].map(n => `OPENFILM_${n}`);
  const before = new Map(names.map(n => [n, process.env[n]]));
  for (const n of names) process.env[n] = join(scratch, n);
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Media');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets/card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="red"/></svg>');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=10', '-t', '0.3', '-pix_fmt', 'yuv420p', join(root, 'assets/clip.mp4')]);
    await mkdir(join(root, 'assets/nested'));
    await writeFile(join(root, 'assets/nested/inside.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 5] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
    page.setDefaultTimeout(15_000);
    let cardProbes = 0;
    page.on('request', request => { const url = new URL(request.url()); if (url.searchParams.get('what') === 'probe' && url.searchParams.get('path') === 'assets/card.svg') cardProbes++; });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-viewer-library]').click();
    const tile = page.locator('[data-media-key="assets/card.svg"]');
    await tile.waitFor().catch(async error => {
      await page.screenshot({ path: 'outputs/media-pool-switch/failure.png' });
      await writeFile('outputs/media-pool-switch/failure.txt', await page.locator('body').innerText());
      throw error;
    });
    await page.waitForFunction(() => document.querySelector('[data-media-key="assets/card.svg"] img')?.naturalWidth > 0);
    await page.waitForFunction(() => document.querySelector('[data-media-key="assets/clip.mp4"] img')?.naturalWidth > 0);
    await page.evaluate(() => {
      window.__videoThumb = document.querySelector('[data-media-key="assets/clip.mp4"] img');
      window.__videoSrc = window.__videoThumb.src;
      window.__tile = document.querySelector('[data-media-key="assets/card.svg"]');
      window.__thumb = window.__tile.querySelector('img');
      window.__thumbSrc = window.__thumb.src;
    });
    const tabs = page.locator('[data-timeline-tabs]');
    await tabs.getByRole('button', { name: '新增时间线', exact: true }).click();
    await page.waitForURL(url => !url.pathname.endsWith(project.id));
    await page.locator('[data-media-key="../../assets/card.svg"]').waitFor();
    assert.deepEqual(await page.evaluate(() => ({ tile: window.__tile === document.querySelector('[data-media-key="../../assets/card.svg"]'), image: window.__thumb.isConnected, url: window.__thumb.src === window.__thumbSrc })), { tile: true, image: true, url: true });
    assert.ok(await page.evaluate(() => window.__videoThumb.isConnected && window.__videoThumb.src === window.__videoSrc), 'video poster is retained too');
    await writeFile(join(root, 'assets/new.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>');
    await page.locator('[data-media-key="../../assets/new.svg"]').waitFor();
    await rm(join(root, 'assets/new.svg'));
    await page.locator('[data-media-key="../../assets/new.svg"]').waitFor({ state: 'detached' });
    await page.locator('[data-media-key="../../assets/nested"]').dblclick();
    await page.locator('[data-media-key="../../assets/nested/inside.svg"]').waitFor();
    await tabs.getByRole('tab', { name: '时间线 01', exact: true }).click();
    await page.locator('[data-media-key="assets/nested/inside.svg"]').waitFor();
    // The same open folder remains visible after switching back.
    assert.equal(await page.locator('[data-media-key="assets/card.svg"]').count(), 0);
    const search = page.locator('[data-browser-toolbar] input:not([type=file])');
    if (!await search.count()) await page.locator('[data-browser-toolbar] button').filter({ has: page.locator('svg.lucide-search') }).click();
    await search.fill('inside');
    await tabs.getByRole('tab', { name: '时间线 02', exact: true }).click();
    assert.equal(await search.inputValue(), 'inside');
    await page.locator('[data-media-key="../../assets/nested/inside.svg"]').waitFor();
    assert.equal(cardProbes, 1, 'unchanged shared image metadata is probed once across switches');
  } finally {
    await browser?.close(); await studio?.close();
    for (const [n, value] of before) { if (value === undefined) delete process.env[n]; else process.env[n] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
