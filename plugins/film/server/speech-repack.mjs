import { kindOf } from '../lib/film-doc.mjs';
import { createHash } from 'node:crypto';
import { groupLook, packCSS, resolvePack } from 'openfilm/kernel/speech-packs';
import { readGroups, transferGroups } from '../lib/caption-groups.mjs';

const marker = 'NOTE CutFlow-pack-v1 ';
const signature = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

// Track only generated elements. If the user edits one, relinquish ownership.
export function stampPack(vtt, pack, indices) {
  pack = resolvePack(pack);
  if (!vtt.styles.includes(packCSS(pack))) vtt.styles.push(packCSS(pack));
  const groups = readGroups(vtt);
  const owned = [];
  for (const i of indices) {
    const g = groups.get(vtt.cues[i]);
    if (g) owned.push([g.id, signature(g)]);
  }
  vtt.notes = vtt.notes.filter((n) => !n.startsWith(marker));
  vtt.notes.push(marker + JSON.stringify({ pack, owned }));
}
export function repack(vtt, patch) {
  const note = vtt.notes.find((n) => n.startsWith(marker));
  if (!note) throw Error('此轨没有自动包装记录，已保留原轨');
  if (
    !patch ||
    !Object.keys(patch).length ||
    Object.keys(patch).some((k) => !['preset', 'visual', 'motion'].includes(k))
  )
    throw Error('请选择视觉或动效');
  const { pack, owned } = JSON.parse(note.slice(marker.length));
  const before = resolvePack(pack);
  const next = resolvePack(patch.preset ? { ...patch, sound: before.sound } : { ...before, ...patch });
  const css = vtt.styles.indexOf(packCSS(before));
  if (css < 0) throw Error('原字幕样式已手工调整，已保留');
  const ids = new Map(owned),
    updates = new Map(),
    indices = [];
  for (const [cue, g] of readGroups(vtt)) {
    if (ids.get(g.id) !== signature(g)) continue;
    const i = vtt.cues.indexOf(cue);
    const move = before.motion !== next.motion;
    const elements = g.elements.map((e) => {
      const active = e.color === groupLook(before, true, i).color;
      const look = groupLook(next, active, i);
      return {
        ...e,
        ...look,
        motion: move && e.motion !== 'none' ? look.motion : e.motion,
      };
    });
    updates.set(g.id, {
      ...g,
      elements,
      motion: move && g.motion !== 'none' ? groupLook(next, true, i).motion : g.motion,
    });
    indices.push(i);
  }
  vtt.styles[css] = packCSS(next);
  vtt.notes = transferGroups(vtt, new Set(), updates).notes;
  stampPack(vtt, next, indices);
}

// Narrow replacement for auto-packaged clips. Preserve every other clip and mix setting.
export function swapSounds({ index, swapSounds, ...extra }, tracks) {
  const row = tracks[index];
  if (
    !Number.isInteger(index) ||
    !row ||
    row.locked ||
    Object.keys(extra).length ||
    !Array.isArray(swapSounds) ||
    !swapSounds.length
  )
    throw Error('Expected an unlocked sound track and replacements');
  const clips = structuredClone(row.clips),
    seen = new Set();
  for (const [id, from, to] of swapSounds) {
    const hits = clips.filter((c) => c.id === id);
    if (
      !id ||
      seen.has(id) ||
      hits.length !== 1 ||
      hits[0].src !== from ||
      hits[0].time ||
      !/^assets\/related\/pack-[\w-]+\/sound-\d+\.(mp3|wav|m4a)$/i.test(from) ||
      typeof to !== 'string' ||
      kindOf({ src: to }) !== 'sound'
    )
      throw Error('无法安全替换该音效，请核对自动片段和原始路径');
    seen.add(id);
    hits[0].src = to;
  }
  return { index, clips };
}
