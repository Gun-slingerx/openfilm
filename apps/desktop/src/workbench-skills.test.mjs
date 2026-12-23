import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setSkillOn } from 'openfilm/skills';
import { registerSkillsIpc } from './skills-ipc.mjs';
import { bindDeliverySkill, deliverySkills } from './workbench-skills.mjs';

test('an IP binding selects an enabled, matching installation in its delivery project only', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'delivery-skills-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const project = join(dataDir, 'Delivery', 'a'.repeat(32));
  const mine = join(dataDir, 'Skills');
  const folder = join(mine, 'video-stylist');
  const env = { OPENFILM_SKILLS: mine, OPENFILM_SHARED_HOME: dataDir };
  await mkdir(project, { recursive: true });
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'SKILL.md'), '---\nname: video-stylist\ndescription: Packaging\n---\nPrivate steps.');
  const find = () => deliverySkills(env).find(s => s.uid === 'local/video-stylist');
  const skill = find();
  assert.deepEqual(Object.keys(skill).sort(), ['digest', 'summary', 'title', 'uid', 'version']);
  assert.equal(JSON.stringify(skill).includes('Private steps'), false);
  const handlers = new Map();
  registerSkillsIpc({ handle: (key, fn) => handlers.set(key, fn) }, {
    dataDir, mine, prefsHome: dataDir, projects: async () => [project, dataDir], trusted: () => true, log() {},
  });
  const list = async (path) => (await handlers.get('desktop:skills:list')({}, { project: path, agent: 'byok' })).delivery;
  assert.equal(await list(project), undefined);
  await bindDeliverySkill(project, skill, env);
  await bindDeliverySkill(dataDir, skill, env);
  assert.equal(await list(dataDir), undefined);
  const selected = await list(project);
  const { openfilm } = await handlers.get('desktop:skills:list')({}, { project, agent: 'byok' });
  assert.equal(selected.name, openfilm.find(s => s.uid === skill.uid).name);
  const texts = await handlers.get('desktop:skills:texts')({}, { project, agent: 'byok', names: [selected.name] });
  assert.match(texts[0].text, /Private steps/);
  await writeFile(join(folder, 'notes.txt'), 'Changed requirements');
  assert.notEqual(find().digest, skill.digest);
  await assert.rejects(bindDeliverySkill(project, skill, env), /skill-unavailable/);
  assert.equal((await list(project)).unavailable, true);
  setSkillOn(skill.uid, false, dataDir);
  assert.equal(find(), undefined);
  assert.equal((await list(project)).unavailable, true);
});

test('chat picker consolidates speech steps while saved references remain readable', async t => {
  const {fileURLToPath} = await import('node:url');
  const {referenceIds, steps, styles} = await import('openfilm/kernel/speech-skills');
  const {packs} = await import('openfilm/kernel/speech-packs');
  const mine = fileURLToPath(new URL('../../../skills/', import.meta.url));
  const dataDir = await mkdtemp(join(tmpdir(), 'chat-skills-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const handlers = new Map();
  registerSkillsIpc({handle: (key, fn) => handlers.set(key, fn)}, {
    dataDir, mine, prefsHome:dataDir, projects:async()=>[dataDir], trusted:()=>true, log() {},
  });
  const request={project:dataDir,agent:'byok'};
  const {openfilm} = await handlers.get('desktop:skills:list')({},request);
  const names = referenceIds.map(id=>'local-'+id);
  assert.ok(openfilm.some(s=>s.uid==='local/cutflow-koubo'));
  for (const id of referenceIds) {
    if (['cutflow-rough-cut','cutflow-segments'].includes(id)) {
      assert.ok(!openfilm.some(s=>s.uid==='local/'+id));
      continue;
    }
    const row = openfilm.find(s=>s.name==='local-'+id);
    assert.equal(row?.shown?.title['zh-CN'],steps[id] ?? packs[styles[id]][0]);
  }
  const pages=await handlers.get('desktop:skills:texts')({},{...request,names});
  assert.deepEqual(pages.map(p=>p.name),names);
  const catalog=deliverySkills({OPENFILM_SKILLS:mine,OPENFILM_SHARED_HOME:dataDir});
  assert.ok(!catalog.some(s=>referenceIds.includes(s.uid.split('/')[1])));
});
