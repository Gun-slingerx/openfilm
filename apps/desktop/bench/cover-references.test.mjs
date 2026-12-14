/** Measure the real menus at window edges, including options that arrive while the submenu is open. */
import { test } from 'node:test';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

test('cover references stay compact; template and image modes route, preview, apply, fail and cancel safely', { timeout: 60_000 }, async () => {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    plugins: [...shellConfig.plugins, {
      name: 'cover-references-fixture',
      configureServer(app) {
        app.middlewares.use('/cover-references', (_req, res, next) => {
          res.setHeader('content-type', 'text/html');
          void app.transformIndexHtml('/cover-references', '<!doctype html><html><body><div id="root"></div><script type="module" src="/bench/cover-references.tsx"></script></body></html>')
            .then((html) => res.end(html), next);
        });
      },
    }],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 900, height: 650 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => localStorage.setItem('cover.designMode','image'));
    await page.route('**/fixture-result.png',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#ca9c34"/></svg>'}));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const items = [1,2,3,4].map(n => ({ id: String(n).repeat(64), name: `封面${n}`, category: n === 1 ? '口播' : '', source: 'CutFlow', favorite: false, width: 480, height: 640 }));
    let attached = [];
    let asked = null;
    const generations=[];
    const seed='doubao-seedream-5-5-261028';
    await page.route('**/api/providers',route=>route.fulfill({json:{providers:[{id:'volcengine',name:'火山引擎',source:'file',connected:true,verbs:['image'],models:{image:[{id:seed,name:'Seedream 5.5'}]}}],catalog:{image:[{key:`volcengine/${seed}`,name:'Seedream 5.5',maker:'volcengine',ways:[{via:'volcengine',model:seed,pays:'key',ready:true}]}]},defaults:{}}}));
    await page.route('**/api/get',async route=>{ generations.push(route.request().postDataJSON()); await new Promise(r=>setTimeout(r,200)); return route.fulfill({json:{ok:true,text:JSON.stringify({src:'assets/made/cover.png'})}}); });
    await page.route('**/api/projects/fixture/agent-write', async route => {
      asked=route.request().postDataJSON();
      return route.fulfill({contentType:'application/x-ndjson',body:JSON.stringify({text:JSON.stringify({facesReviewed:true,faces:[{x:0.4,y:0.4,w:0.15,h:0.15}],decoration:{x:0.1,y:0.8,w:0.3,h:0.12,prompt:'gold texture'},layers:[{kind:'text',text:'农机配件',x:0.08,y:0.1,w:0.84,h:0.18,fontSize:0.08},{kind:'rect',x:0.08,y:0.3,w:0.2,h:0.015,background:'#ffcc00'}]})})+'\n'});
    });
    await page.route('**/api/plugins/film/**', async route => {
      const req=route.request(), url=new URL(req.url());
      if(url.pathname.endsWith('/image')) return route.fulfill({status:200,contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="blue"/></svg>'});
      if(req.method()==='PATCH') { const item=items.find(i=>url.pathname.endsWith(i.id)); Object.assign(item,req.postDataJSON()); return route.fulfill({json:item}); }
      if(url.pathname.endsWith('/attach')) { attached=req.postDataJSON().ids; return route.fulfill({json:{items:attached.map(id=>({...items.find(i=>i.id===id),path:`assets/cover-references/${id}.jpg`}))}}); }
      return route.fulfill({json:{items}});
    });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/cover-references`);
    assert.equal(await page.getByText('AI 封面设计',{exact:true}).count(),1);
    await page.getByRole('button',{name:'预览 封面1',exact:true}).click();
    await page.getByRole('button',{name:'选为参考',exact:true}).click();
    await page.getByRole('button',{name:'下一张',exact:true}).click();
    await page.getByRole('button',{name:'选为参考',exact:true}).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.getByRole('checkbox',{name:'选择 封面3',exact:true}).check();
    await page.getByRole('checkbox',{name:'选择 封面4',exact:true}).click();
    assert.equal(await page.getByRole('checkbox',{name:'选择 封面4',exact:true}).isChecked(),false);
    await page.getByRole('button',{name:'用于 AI 参考',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-attached]').textContent.includes('assets/cover-references'));
    assert.equal(attached.length,3);
    assert.equal(asked,null,'selecting references does not call AI');
    const bounds = await page.locator('[data-cover-ai-pictures] > [data-cover-ai-picture]').evaluateAll(els=>els.map(e=>{const b=e.getBoundingClientRect();return {w:b.width,h:b.height,y:b.y};}));
    assert.equal(bounds.length,4);
    assert.ok(bounds.every(b=>b.w===48 && b.h===48 && b.y===bounds[0].y),JSON.stringify(bounds));
    await page.getByRole('button',{name:'预览主参考',exact:true}).click();
    assert.equal(await page.getByRole('dialog',{name:'图片预览'}).count(),1);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog',{name:'图片预览'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'生成独立装饰',exact:true}).count(),0);
    assert.equal(await page.getByRole('combobox',{name:'选择生图模型'}).count(),1);
    await page.locator('[data-cover-ai-words]').fill('标题：农机配件');
    await page.locator('[data-cover-ai-send]').click();
    await page.getByRole('button',{name:'应用生成封面',exact:true}).waitFor();
    assert.equal(asked,null,'no dialogue model is called');
    assert.equal(await page.locator('select[aria-label="选择生图模型"] option').count(),1);
    assert.equal(generations.length,1);assert.equal(generations[0].model,seed);
    assert.equal(generations[0].args.transparent,undefined);
    const inputs=['assets/frame.jpg',...attached.map(id=>`assets/cover-references/${id}.jpg`)];
    assert.deepEqual(generations[0].args.ref,inputs,'base then primary reference then auxiliary references');
    assert.equal(generations[0].args.ratio,'9:16');
    assert.match(generations[0].args.prompt,/seedream-reference-cover/);
    assert.match(generations[0].args.prompt,/字号层级/);
    await page.getByRole('button',{name:'应用生成封面',exact:true}).click();
    await page.waitForFunction(()=>document.body.dataset.coverEdit).catch(async()=>{throw new Error(await page.locator('body').innerText());});
    const whole=JSON.parse(await page.evaluate(()=>document.body.dataset.coverEdit));assert.deepEqual(whole.undone,whole.before);
    await page.locator('[data-cover-ai-again]').click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-cover-ai-round="done"]').length===2);
    assert.deepEqual(generations[1].args.ref,inputs,'retry keeps original inputs after applying a generated image');
    await page.locator('[data-cover-ai-words]').fill('标题：再次测试');await page.locator('[data-cover-ai-send]').click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-cover-ai-round="done"]').length===3);
    assert.deepEqual(generations[2].args.ref,['assets/made/cover.png', ...inputs.slice(1)],'a new request uses the visible cover after applying');
    await page.getByRole('button',{name:'测试切换选帧',exact:true}).click();
    await page.getByRole('button',{name:'移除封面画面',exact:true}).click();
    await page.getByRole('button',{name:'添加当前封面画面',exact:true}).click();
    const currentFrame = 'covers/9x16/frame-10080-v1.jpg';
    assert.equal(await page.locator('[data-cover-ai-composer] img').first().getAttribute('src'),'/'+currentFrame);
    await page.locator('[data-cover-ai-words]').fill('标题：换帧后生成');
    await page.locator('[data-cover-ai-send]').click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-cover-ai-round="done"]').length===4);
    assert.deepEqual(generations[3].args.ref,[currentFrame, ...inputs.slice(1)],'reattaching uses the newly selected V1 frame');
    await page.route('**/api/get',route=>route.fulfill({status:503,json:{ok:false,error:'unavailable'}}));
    await page.locator('[data-cover-ai-words]').fill('标题：失败测试');await page.locator('[data-cover-ai-send]').click();
    await page.getByRole('alert').waitFor();assert.equal(asked,null);
    if(process.env.COVER_CHECK_OUTPUT){await mkdir(process.env.COVER_CHECK_OUTPUT,{recursive:true});await page.screenshot({path:`${process.env.COVER_CHECK_OUTPUT}/skill.png`});}
    await page.route('**/api/get',async route=>{await new Promise(r=>setTimeout(r,600));await route.fulfill({json:{ok:true,text:JSON.stringify({src:'assets/made/cancelled.png'})}}).catch(()=>{});});
    await page.locator('[data-cover-ai-words]').fill('取消测试');await page.locator('[data-cover-ai-send]').click();
    await page.locator('[data-cover-ai-round="thinking"]').waitFor();await page.locator('[data-cover-ai-send]').click();
    await page.getByRole('alert').filter({hasText:'已停止等待'}).waitFor();
    await page.setViewportSize({width:650,height:700});
    assert.ok((await page.locator('[data-cover-ai-picture]').evaluateAll(es=>es.map(e=>e.getBoundingClientRect().width))).every(w=>w===48));
    await page.getByRole('button',{name:'收藏 封面1',exact:true}).click();
    await page.getByRole('button',{name:'☆ 收藏',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-reference-card]').length===1);
    await page.getByRole('textbox',{name:'搜索参考封面'}).fill('不存在');
    assert.equal(await page.locator('[data-reference-card]').count(),0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});
