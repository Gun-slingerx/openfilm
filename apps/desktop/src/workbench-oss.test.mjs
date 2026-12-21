import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWorkbench, storageUrl} from './workbench.mjs';

const host='https://cutflow-public-assets-20261105.oss-cn-heyuan.aliyuncs.com/';
const key='editing/v1/'+'a'.repeat(32)+'/'+'b'.repeat(32);
const query='?Signature=example%2Fonly';
test('OSS layouts preserve signed paths and parameters',()=>{
  for(const marker of ['', '.parts2','.parts4']) for(const ext of ['mp4','mov','m4v','jpg','jpeg','png','webp']){
    const path=key+marker+'.'+ext;
    for(const raw of [path,encodeURIComponent(path)]){
      const url=host+raw+query;
      assert.equal(storageUrl(url).href,url);
    }
  }
  for(const suffix of ['.parts3.mp4','.parts24.mp4','.parts2.parts4.mp4','.parts4.exe','.mp4.zip','.parts2.mp4%2fextra','.parts4.mp4#x'])
    assert.throws(()=>storageUrl(host+key+suffix));
  assert.throws(()=>storageUrl('https://example.org/'+key+'.parts2.mp4'));
});
for(const mode of ['parts2','parts4','invalid','http','size','short','edit']){
  test('delivery download and stage reporting — '+mode,async t=>{
    const dir=await mkdtemp(join(tmpdir(),'cf-oss-check-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const {privateKey}=generateKeyPairSync('ed25519');
    await writeFile(join(dir,'workbench-key.bin'),JSON.stringify({
      enabled:true,account:'test',secret:privateKey.export({type:'pkcs8',format:'pem'})
    }));
    const clip=join(dir,'fixture.mp4');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=90x160:d=0.6','-pix_fmt','yuv420p',clip]);
    const video=mode==='edit'?Buffer.from('invalid video'):await readFile(clip);
    const image=Buffer.from('fixture');
    const project='c'.repeat(32);
    const root=join(dir,'Delivery',project);
    const urls=[host+encodeURIComponent(key+'.'+(mode==='invalid'?'parts3':mode==='parts4'?'parts4':'parts2')+'.mp4')+query,host+key+'.png'+query];
    let poll,report,assembled=false;
    t.mock.method(globalThis,'setInterval',fn=>{poll??=fn;return {unref(){}}});
    t.mock.method(globalThis,'fetch',async (input,opts)=>{
      const i=urls.indexOf(String(input));
      if(i>=0){
        const bytes=i?image:video;
        return new Response(mode==='short'?bytes.subarray(0,3):bytes,{status:mode==='http'?403:200,
          headers:{'content-length':String(mode==='size'?1:bytes.length)}});
      }
      assert.equal(input,'https://client.heisedelu.cn/api/mini/v1/agent');
      const msg=JSON.parse(opts.body);
      let data={};
      if(msg.action==='poll')data={job:{id:'test',project,state:'editing',attempt:'a',files:['video','image'],
        style:{name:'demo',preset:'demo',head:0,tail:0,volume:100,pause:0}}};
      if(msg.action==='source'){
        const n=msg.asset==='video'?0:1;
        data={kind:msg.asset,ext:n?'png':'mp4',size:n?image.length:video.length,url:urls[n]};
      }
      if(msg.action==='fail')report=msg.error;
      return Response.json({ok:true,data});
    });
    createWorkbench({dir,storage:{decryptString:b=>b.toString()},env:{...process.env,OPENFILM_HOME:dir,OPENFILM_SKILLS:dir},
      prepareProject:async()=>{assembled=true;throw Error('test stops before render')}});
    await poll();
    for(let i=0;i<250&&!report;i++)await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(report);assert.ok(!report.includes('Signature'));
    if(mode.startsWith('parts')){
      assert.equal(assembled,true);
      assert.deepEqual(await readFile(join(root,'video-0.mp4')),video);
      assert.deepEqual(await readFile(join(root,'image-1.png')),image);
      assert.match(await readFile(join(root,'film.html'),'utf8'),/video-0.mp4/);
      assert.match(report,/PROJECT_FAILED/);
    }else{
      assert.ok(report.includes({invalid:'ASSET_URL_INVALID',http:'HTTP 403',size:'ASSET_SIZE_MISMATCH',short:'ASSET_SIZE_MISMATCH',edit:'EDIT_FAILED'}[mode]),report);
    }
  });
}
