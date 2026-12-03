import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { importReference, listReferences, patchReference, attachReferences, referenceImage } from './cover-references.mjs';
test('reference images deduplicate, persist metadata, and attach independently to projects', async () => {
 const dir = await mkdtemp(join(tmpdir(),'cover-refs-test-')); const before = process.env.OPENFILM_SHARED_HOME;
 process.env.OPENFILM_SHARED_HOME=dir;
 try {
  const file=join(dir,'test.png'); execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=480x640','-frames:v','1',file]);
  const data=(await readFile(file)).toString('base64');
  const a=await importReference({name:'测试封面',data});
  const b=await importReference({name:'重复',data}); assert.equal(a.id,b.id); assert.equal((await listReferences()).length,1);
  await patchReference(a.id,{favorite:true,category:'口播',id:'bad'}); assert.equal((await listReferences())[0].favorite,true);
  const root=join(dir,'project'); await mkdir(root);
  const attached=await attachReferences(root,[a.id]);
  assert.deepEqual(await readFile(join(root,attached[0].path)),await referenceImage(a.id,'full'));
  await assert.rejects(()=>attachReferences(root,['../private']));
  await assert.rejects(()=>attachReferences(root,[a.id,a.id]));
  await assert.rejects(()=>importReference({name:'bad',data:Buffer.from('<svg/>').toString('base64')}));
  await assert.rejects(()=>importReference({data:'a'.repeat(15*1024*1024)}));
 } finally { if(before===undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME=before; await rm(dir,{recursive:true,force:true}); }
});
