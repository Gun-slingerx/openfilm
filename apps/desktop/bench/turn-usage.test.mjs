import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';
test('usage switch is off by default; completed visible turns fetch once; disabling hides it', async () => {
  const server = await createServer({ ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), server: { host: '127.0.0.1', port: 0 }, logLevel: 'error', plugins: [...shellConfig.plugins, {
    name: 'usage-fixture', configureServer(app) { app.middlewares.use('/usage-fixture', (_req, res, next) => { res.setHeader('content-type', 'text/html'); void app.transformIndexHtml('/usage-fixture', '<html><body><div id="root"></div><script type="module" src="/bench/turn-usage.tsx"></script></body></html>').then(html => res.end(html), next); }); },
  }] });
  let browser;
  try {
    await server.listen(); browser = await chromium.launch({ headless: true });
    const page = await browser.newPage(); const errors=[]; page.on('pageerror', e=>errors.push(e.message));
    await page.goto(server.resolvedUrls.local[0] + 'usage-fixture');
    await page.getByText('开关', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-turn-usage]').count(), 0);
    assert.equal(await page.evaluate(()=>window.usageFixture.reads()),0);
    await page.getByText('开关', { exact: true }).click();
    await page.getByText('Token：完成后统计').waitFor();
    assert.equal(await page.evaluate(()=>window.usageFixture.reads()),0);
    await page.getByText('完成', { exact: true }).click();
    await page.getByText('输入 360 · 输出 45 · 缓存读取 200 Token').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.usageFixture.calls()), [{ project: '/fixture/timeline', turnId: 'local:fixture' }]);
    await page.getByText('开关', { exact: true }).click();
    await page.locator('[data-turn-usage]').waitFor({ state:'detached' });
    assert.deepEqual(errors,[]);
  } finally { await browser?.close(); await server.close(); }
});
