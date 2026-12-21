import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { writeGroups, readGroups } from '../../film/lib/caption-groups.mjs';
import { readVtt, writeVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('inline and inspector caption edits preserve other lines, motion and timing', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-caption-tracks-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Captions');
    await mkdir(root, { recursive: true });
    await writeFile(
      join(root, 'card.html'),
      '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:8,width:640,height:360,frame(){}}</script>'
    );
    await writeFile(join(root, 'original.vtt'), 'WEBVTT\n\nfirst\n00:00:00.000 --> 00:00:02.000\nOriginal caption\n');
    const grouped = readVtt(
      'WEBVTT\n\ng1\n00:00:00.000 --> 00:00:04.000\n你像咱们看啊 咱们这台704杠B\n\ng2\n00:00:05.000 --> 00:00:07.000\n下一句\n'
    );
    writeGroups(
      grouped,
      [
        {
          id: 'g1',
          preset: 'title_subtitle',
          align: 'left',
          y: 34,
          elements: [
            { text: '你像咱们看啊 咱们这台', role: 'title', at: 0, size: 55, motion: 'none' },
            { text: '704杠B', role: 'subtitle', at: 0.02, size: 64, dx: 2, motion: 'up' },
          ],
        },
      ],
      true
    );
    await writeFile(join(root, 'group.vtt'), writeVtt(grouped));
    await writeFile(
      join(root, 'film.html'),
      filmHtml({
        stage: { w: 640, h: 360 },
        tracks: [
          { clips: [], captions: { src: 'group.vtt', kind: 'captions', label: 'Group' } },
          { clips: [], captions: { src: 'original.vtt', kind: 'captions', label: 'Original' } },
          { clips: [{ id: 'card', src: 'card.html', time: [0, 8] }] },
        ],
      })
    );
    const project = await openProject(root);
    studio = await startStudio({ editorDir: process.env.OPENFILM_TEST_EDITOR_DIR, port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1100 },
      locale: 'en-US',
      reducedMotion: 'reduce',
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem(
        'openfilm.workspace.current.v3',
        JSON.stringify({
          version: 3,
          arrangements: {
            cut: {
              mode: 'cut',
              tree: null,
              assets: true,
              chat: true,
              libraryDock: 'chat',
              chatSide: 'left',
              assetsWidth: 320,
              libraryHeight: 280,
              chatWidth: 420,
              blocks: { timeline: { open: true, edge: 'bottom', size: 440 } },
            },
          },
        })
      );
      localStorage.setItem(
        'openfilm.workspace.page.v1',
        JSON.stringify({
          assets: true,
          chat: true,
          libraryDock: 'chat',
          chatSide: 'left',
          assetsWidth: 320,
          libraryHeight: 280,
          chatWidth: 420,
        })
      );
      localStorage.setItem('openfilm.language', 'en');
    });
    const vtt = async (src) => readVtt(await readFile(join(root, src), 'utf8'));
    const until = async (check, what) => {
      for (let i = 0; i < 100; i += 1) {
        if (await check()) return;
        await page.waitForTimeout(100);
      }
      assert.fail(what);
    };
    const block = (id) =>
      page.locator('[data-block-kind="caption"]').and(page.locator(`[data-block-id=${JSON.stringify(id)}]`));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await block('cue:original.vtt#first').waitFor();

    page.setDefaultTimeout(4500);
    const popup = page.locator('[data-caption-edit="inline"]');
    const panel = page.locator('[data-caption-edit="panel"]');
    const edit = async (field, value) => {
      await field.fill(value);
      await field.press('Enter');
      await popup.waitFor({ state: 'detached' });
    };
    const plain = async () => (await vtt('original.vtt')).cues[0].text;
    const group = async () => [...readGroups(await vtt('group.vtt')).values()][0];
    const before = await group();
    await block('cue:original.vtt#first').dblclick();
    await edit(popup.locator('textarea'), '普通字幕');
    await until(async () => (await plain()) === '普通字幕', 'normal timeline');
    await page.locator('[data-caption-hit="first"]').first().waitFor();
    const clickStage = async (id, ratio) => {
      const r = await page
        .locator('[data-caption-hit="' + id + '"]')
        .first()
        .boundingBox();
      await page.mouse.dblclick(r.x + r.width / 2, r.y + r.height * ratio);
    };
    await clickStage('first', 0.5);
    await edit(popup.locator('textarea'), '预览改字');
    await until(async () => (await plain()) === '预览改字', 'normal stage');
    await until(async () => (await panel.locator('textarea').nth(0).inputValue()) === '预览改字', 'panel refreshed');
    await edit(panel.locator('textarea'), '面板改字');
    await until(async () => (await plain()) === '面板改字', 'normal panel');
    await block('cue:group.vtt#g1').dblclick();
    await popup.waitFor();
    await popup.locator('textarea').nth(1).fill('取消修改');
    await page.keyboard.press('Escape');
    await popup.waitFor({ state: 'detached' });
    assert.deepEqual(await group(), before);
    await page.locator('[data-group-time="1"]').dblclick();
    await popup.waitFor();
    assert.equal(await popup.locator('textarea:focus').inputValue(), '704杠B');
    await edit(popup.locator('textarea:focus'), '704-B');
    await until(async () => (await group()).elements[1].text === '704-B', 'group timeline');
    await page.waitForTimeout(400);
    await clickStage('g1', 0.78);
    await popup.waitFor();
    assert.equal(await popup.locator('textarea:focus').inputValue(), '704-B');
    await edit(popup.locator('textarea:focus'), '704-C');
    await until(async () => (await group()).elements[1].text === '704-C', 'group stage');
    await until(async () => (await panel.locator('textarea').nth(1).inputValue()) === '704-C', 'panel refreshed');
    await edit(panel.locator('textarea').nth(1), '704-D');
    await until(async () => (await group()).elements[1].text === '704-D', 'group panel');
    await until(async () => (await page.locator('[data-group-time="1"]').innerText()).includes('704-D'), 'timeline refreshed after group panel');
    before.elements[1].text = '704-D';
    assert.deepEqual(await group(), before);
    assert.equal((await vtt('group.vtt')).cues[1].text, '下一句');
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await group()).elements[1].text === '704-C', 'undo single edit');
    await until(async () => (await page.locator('[data-group-time="1"]').innerText()).includes('704-C'), 'timeline refreshed after undo single edit');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await until(async () => (await group()).elements[1].text === '704-D', 'redo single edit');
    await until(async () => (await page.locator('[data-group-time="1"]').innerText()).includes('704-D'), 'timeline refreshed after redo single edit');
    await block('cue:group.vtt#g1').dblclick();
    await popup.locator('textarea').nth(1).fill('704-E');
    await popup.getByRole('button', { name: '确定' }).click();
    await until(async () => (await group()).elements[1].text === '704-E', 'confirm');
    assert.equal(await plain(), '面板改字');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
