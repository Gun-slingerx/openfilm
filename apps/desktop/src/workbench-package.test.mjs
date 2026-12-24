import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deliverySkills,packageOrder} from './workbench-skills.mjs';
import {filmHtml} from '../../../plugins/film/lib/film-doc.mjs';

test('only verified, edited timelines can proceed',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cf-package-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const env={OPENFILM_SKILLS:root+'/Skills',OPENFILM_SHARED_HOME:root};
  await mkdir(root+'/Skills/voice',{recursive:true});
  await writeFile(root+'/Skills/voice/SKILL.md','---\nname: voice\ndescription: Voice packaging\n---\nExample private instruction');
  const bind=deliverySkills(env).find(s=>s.uid==='local/voice');
  assert.ok(bind);
  const save=(length,volume=1)=>writeFile(join(root,'film.html'),filmHtml({stage:{w:1080,h:1920},
    tracks:[{clips:[{id:'shot-1',src:'video-0.mp4',at:0,time:[0,length],volume}]}]}));
  await save(3);
  let mode='trim',closed=0;
  class Runner{
    constructor(opts){this.opts=opts}
    async start(){}
    async prompt([p]){
      assert.match(p.text,/Example private/);
      if(mode==='trim')await save(2);
      if(mode==='volume')await save(2,0.8);
      if(mode!=='failed')this.opts.onUpdate({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'CUTFLOW_PACKAGED'}});
      return 'end_turn';
    }
    close(){closed++}
  }
  const run=b=>packageOrder(root,b,env,new AbortController().signal,root,Runner);
  await run(bind);
  await assert.rejects(run(bind),/unchanged/);
  mode='volume';await assert.rejects(run(bind),/unchanged/);
  mode='failed';await assert.rejects(run(bind),/incomplete/);
  await assert.rejects(run({...bind,digest:'wrong'}),/unavailable/);
  assert.equal(closed,4);
});

import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createWorkbench} from './workbench.mjs';
import {fingerprint} from './workbench-film.mjs';
import {readFilmFile} from '../../../plugins/film/lib/film-doc.mjs';

for(const mode of ['success','unchanged','declined','old-server']){
  test('order through signed agent API with mock model and renderer: '+mode,async t=>{
    const dir=await mkdtemp(join(tmpdir(),'cf-integration-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const {privateKey}=generateKeyPairSync('ed25519');
    await writeFile(join(dir,'workbench-key.bin'),JSON.stringify({
      enabled:true,autoPackage:mode!=='declined',packageAI:'deepseek:flash',account:'test',secret:privateKey.export({type:'pkcs8',format:'pem'})
    }));
    const env={...process.env,OPENFILM_SKILLS:dir+'/Skills',OPENFILM_SHARED_HOME:dir};
    await mkdir(dir+'/Skills/voice',{recursive:true});
    await writeFile(dir+'/Skills/voice/SKILL.md','---\nname: voice\ndescription: Voice packaging\n---\nExample instruction');
    const skill=deliverySkills(env).find(s=>s.uid==='local/voice');
    assert.ok(skill);
    const clip=join(dir,'fixture.mp4');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=90x160:d=0.6','-pix_fmt','yuv420p',clip]);
    const video=await readFile(clip);
    const url='https://cutflow-public-assets-20261105.oss-cn-heyuan.aliyuncs.com/editing/v1/'+'a'.repeat(32)+'/'+'b'.repeat(32)+'.parts2.mp4';
    const events=[];
    let poll,report,proof,sent;
    t.mock.method(globalThis,'setInterval',fn=>{poll??=fn;return {unref(){}}});
    t.mock.method(globalThis,'fetch',async (input,opts)=>{
      if(String(input)===url)return new Response(video,{headers:{'content-length':String(video.length)}});
      const m=JSON.parse(opts.body);
      events.push(m.stage||m.action);
      let data={};
      if(m.action==='poll')data={job:{id:'test',project:'c'.repeat(32),state:'editing',
        packageProtocol:mode==='old-server'?undefined:1,attempt:'a',files:['video'],
        style:{name:'demo',skill,head:0,tail:0,volume:100,pause:0}}};
      if(m.action==='source')data={kind:'video',ext:'mp4',size:video.length,url};
      if(m.stage==='rendering')proof=m.after;
      if(m.action==='init'){sent=m.hash;data={chunk:1048576}}
      if(m.action==='parts')data={urls:[url]};
      if(m.action==='fail')report=m.error;
      return Response.json({ok:true,data});
    });
    class Session{
      constructor(opts){this.opts=opts}
      async start(){
        assert.equal(this.opts.agent,'deepseek');
        assert.equal(this.opts.env.DEEPSEEK_API_KEY,'test-only');
        return {configOptions:[{id:'model',category:'model',currentValue:'old'}]};
      }
      async setConfigOption(id, value){
        assert.deepEqual([id,value],['model','flash']);
        events.push('model');
        return {configOptions:[{id,currentValue:value}]};
      }
      async prompt(){
        const file=join(this.opts.cwd,'film.html');
        const {doc}=readFilmFile(await readFile(file,'utf8'));
        if(mode==='success'){
          doc.tracks[0].clips[0].time[1]=0.4;
          await writeFile(file,filmHtml(doc));
        }
        this.opts.onUpdate({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'CUTFLOW_PACKAGED'}});
        return 'end_turn';
      }
      close(){}
    }
    createWorkbench({dir,env,Session,
      agents:()=>[{id:'deepseek',status:'ready',name:'DeepSeek',catalog:{models:[{id:'flash',name:'Flash'}]}}],
      agentOptions:async agent=>{assert.equal(agent,'deepseek');return {env:{DEEPSEEK_API_KEY:'test-only'}}},
      storage:{decryptString:b=>b.toString()},confirm:async()=>assert.fail('Unexpected prompt'),
      render:async(root,approved,signal,send)=>{
        events.push('render');
        const out=join(dir,'sample.mp4');
        execFileSync('ffmpeg',['-v','error','-i',join(root,'video-0.mp4'),'-t','0.4',out]);
        await send(out,await fingerprint(root));
      }});
    poll();
    for(let i=0;i<250&&!report&&!events.includes('finish');i++)await new Promise(resolve=>setTimeout(resolve,20));
    if(mode==='success'){
      assert.deepEqual(events,['poll','downloading','source','assembling','packaging','model','rendering','render','init','parts','finish'],report);
      assert.equal(proof,sent);assert.ok(sent);
    }else{
      assert.ok(!events.includes('render')&&!events.includes('init'));
      assert.equal(events.includes('model'),mode==='unchanged');
      assert.ok(report?.startsWith({unchanged:'AI_NO_EDIT',declined:'AI_DISABLED','old-server':'SERVER_UPDATE'}[mode]),report);
    }
  });
}
