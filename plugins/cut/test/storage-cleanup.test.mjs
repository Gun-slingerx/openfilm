import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('storage settings preview, cancel, opt-in and selective cleanup', { timeout: 60000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-clean-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'].map((n) => 'OPENFILM_' + n);
  const before = new Map(names.map((n) => [n, process.env[n]]));
  for (const n of names) process.env[n] = join(scratch, n);
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Storage');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
    const project = await openProject(root);
    const cache = join(root, 'timelines/tl-test/.openfilm/cache');
    for (const name of ['look', 'frames', 'turn-files']) {
      await mkdir(join(cache, name), { recursive: true });
      await writeFile(join(cache, name, 'test'), Buffer.alloc(2000000));
    }
    const old = new Date(Date.now() - 5 * 86400000);
    for (const path of ['look/test', 'look']) await utimes(join(cache, path), old, old);
    studio = await startStudio({ editorDir: process.env.OPENFILM_TEST_EDITOR_DIR, port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ locale: 'zh-CN' });
    page.setDefaultTimeout(8000);
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    await page.locator('[data-timeline-tabs]').waitFor();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:open-settings')));
    await page.locator('[data-storage-row]').click();
    await page.getByText('查看项目空间明细').click();
    await page.getByText('撤销记录', { exact: true }).waitFor();
    const auto = page.getByRole('checkbox', { name: '空闲时自动清理过期缓存' });
    assert.equal(await auto.isChecked(), false);
    await auto.click();
    await page.locator('input:checked').and(auto).waitFor();
    await page.getByRole('button', { name: '清理缓存', exact: true }).click();
    await page.getByText(/预计可释放 4 MB/).waitFor();
    await page.keyboard.press('Escape');
    await stat(join(cache, 'look/test'));
    await page.getByRole('button', { name: /清理过期缓存/ }).click();
    await page.getByText(/预计可释放 2 MB/).waitFor();
    await page.getByRole('button', { name: '清理缓存', exact: true }).last().click();
    await page.getByText(/已清理 2 MB/).waitFor();
    await assert.rejects(stat(join(cache, 'look/test')), { code: 'ENOENT' });
    for (const n of ['turn-files', 'frames']) await stat(join(cache, n, 'test'));
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, v] of before) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
