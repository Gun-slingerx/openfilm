import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { offeredSkills, skillDigest, SKILL_UID } from 'openfilm/skills';

const bindingFile = 'cutflow-skill.json';
const localized = (words) => words?.['zh-CN'] || words?.zh || words?.en;

// Share the same installed, enabled library as the composer, excluding project-private skills.
export function deliverySkills(env) {
  const mine = env.OPENFILM_SKILLS || (env.OPENFILM_LIBRARY ? join(dirname(env.OPENFILM_LIBRARY), 'Skills') : undefined);
  const home = env.OPENFILM_SHARED_HOME || env.OPENFILM_HOME;
  const { usable } = offeredSkills({ mine, home });
  const catalog = new Map();
  for (const skill of usable) {
    if (!SKILL_UID.test(skill.uid) || skill.source === 'project' || catalog.has(skill.uid)) continue;
    const digest = skillDigest(skill.folder);
    if (digest.startsWith('unread-')) continue;
    catalog.set(skill.uid, {
      uid: skill.uid,
      title: (localized(skill.shown?.title)?.trim() || skill.name).slice(0, 100),
      version: (skill.version || '').slice(0, 48),
      summary: (localized(skill.shown?.summary) || skill.description || '').trim().slice(0, 240),
      digest,
    });
  }
  return [...catalog.values()];
}

export async function bindDeliverySkill(root, binding, env) {
  const local = deliverySkills(env).find((s) => s.uid === binding.uid && s.digest === binding.digest);
  if (!local) throw Error('skill-unavailable');
  await writeFile(join(root, bindingFile), JSON.stringify(local, null, 2), { flag: 'wx' });
}

// Only the paired device's own delivery projects can suggest a skill in the editor.
export async function deliverySelection(dataDir, project, usable) {
  if (!dataDir || !project || dirname(resolve(project)) !== resolve(dataDir, 'Delivery') ||
      !/^[a-f0-9]{32}$/.test(basename(project))) return null;
  let binding;
  try {
    binding = JSON.parse(await readFile(join(project, bindingFile), 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT' ? null : { unavailable: true };
  }
  const skill = usable.find((s) => s.source !== 'project' && s.uid === binding?.uid);
  if (!skill || skillDigest(skill.folder) !== binding.digest) return { unavailable: true };
  return { name: skill.as, description: skill.description, title: localized(skill.shown?.title) || skill.name };
}
