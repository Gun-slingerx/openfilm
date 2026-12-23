// AI supplies semantic choices in the same edit-plan. Local matches only fill
// unambiguous gaps; no separate model request, transcription or audio write.
import { cueNodes, cuePlain } from 'openfilm/kernel/webvtt';
import { groupRoles, readGroups, writeGroups } from '../lib/caption-groups.mjs';
import { kindOf } from '../lib/film-doc.mjs';
import { transcript } from './media-analysis.mjs';

import { groupLook, resolvePack, packs } from 'openfilm/kernel/speech-packs';
const customer = 'zhugo-nongji-koubo';
const ma = 'mago-nongji-koubo';
const zhao = 'zhaojie-nongji-koubo';
function speakerStyle(profile, active, preset) {
  if (profile === zhao) return {font:'song',size:active ? 76 : 64,color:active ? '#ffd47d' : '#fffbf3',motion:active ? 'pop' : 'up'};
  if (profile === ma) return {font:'song',size:active ? 102 : 60,color:active ? (preset === 'tag' ? '#ff554b' : '#fff1ae') : '#ffffff',motion:active ? 'pop' : 'up'};
}
const round = (n) => Math.round(n * 1000) / 1000;
const patterns = [
  ['model_number', /^(.{1,8}?)(\d{3,5})([-－][a-zA-Z0-9]{1,7})([。！!]?)$/u],
  ['number_emphasis', /^(\d+(?:\.\d+)?)(马力|公斤|千克|吨|公里|毫米|厘米|万元|元|亩|升|匹|%|％|转每分)[。！!]?$/u],
  ['qa', /^(.{1,10}[?？])(.{1,10})$/u],
  ['comparison', /^(.{1,8})(?:[ ]?(?:VS|vs|对比)[ ]?)(.{1,8})$/u],
  ['tag', /^((?:注意|重点|提醒|结论|提示)[：:])(.{2,12})$/u],
  ['title_subtitle', /^(.{2,7}[：:])(.{2,12})$/u],
  ['staircase', /^(第一[、，].{1,5}，)(第二[、，].{1,5}，)(第三[、，].{1,5})$/u],
  ['stack', /^([^、，]{2,5}、)([^、，]{2,5}、)([^、，]{2,5})$/u],
];
export function inferGroup(text) {
  for (const [preset, re] of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    let parts = m.slice(1);
    if (preset === 'model_number') {
      if (/\d$/.test(m[1]) || /^\d/.test(m[1])) continue;
      parts = [m[1], m[2], m[3] + m[4]];
    }
    if (preset === 'number_emphasis' || preset === 'comparison') parts = [m[1], text.slice(m[1].length)];
    if (parts.every((p) => p.trim())) return { preset, parts };
  }
}

function stamps(cue) {
  let text = '';
  const times = new Map();
  function walk(nodes) {
    for (const node of nodes) {
      if (node.type !== 'text') {
        walk(node.children);
        continue;
      }
      if (node.t != null && !times.has(text.length)) times.set(text.length, node.t);
      text += node.text;
    }
  }
  walk(cueNodes(cue.text));
  return { text, times };
}

// Only accept an exact, unique match on a single audible source clip after cuts.
export async function sourceWords(value, assets) {
  const cache = new Map(),
    spans = [];
  for (const row of value.tracks) {
    if (row.hidden || row.muted) continue;
    for (const clip of row.clips) {
      if (
        clip.disabled ||
        clip.reverse ||
        clip.muted ||
        clip.volume === 0 ||
        !['video', 'sound'].includes(kindOf(clip))
      )
        continue;
      const info = await assets.inspect(clip.src);
      if (!info.hasAudio) continue;
      if (!cache.has(clip.src)) {
        const data = await transcript(clip.src, assets, info.stamp[1]);
        cache.set(
          clip.src,
          data.cues.map((c) => ({ ...stamps(c), start: c.start, end: c.end }))
        );
      }
      const [lo = 0, hi = info.duration] = clip.time ?? [],
        speed = clip.speed ?? 1;
      const filmTime = (t) => round((clip.at ?? 0) + (t - lo) / speed);
      for (const line of cache.get(clip.src)) {
        if (line.end <= lo || line.start >= hi || !line.times.size) continue;
        spans.push({
          ...line,
          from: filmTime(Math.max(line.start, lo)),
          to: filmTime(Math.min(line.end, hi)),
          filmTime,
        });
      }
    }
  }
  return (cue, text) => {
    const hits = [];
    for (const s of spans) {
      if (s.from > cue.start + 0.05 || s.to < cue.end - 0.12) continue;
      const spoken = text.replace(/\n/g, '');
      const pos = s.text.indexOf(spoken);
      if (pos < 0 || pos !== s.text.lastIndexOf(spoken)) continue;
      const start = pos === 0 ? s.start : s.times.get(pos);
      if (start === undefined || Math.abs(s.filmTime(start) - cue.start) > 0.12) continue;
      hits.push((offset) => {
        const key = pos + text.slice(0, offset).replace(/\n/g, '').length;
        return s.times.has(key) ? s.filmTime(s.times.get(key)) : undefined;
      });
    }
    return hits.length === 1 ? hits[0] : undefined;
  };
}
function entrances(cue, parts, lookup) {
  const { text, times } = stamps(cue);
  const source = lookup?.(cue, text);
  let cursor = 0;
  const at = parts.map((part, i) => {
    const t = i ? times.get(cursor) ?? source?.(cursor) : cue.start;
    cursor += part.length;
    return t;
  });
  const timed =
    parts.length > 1 &&
    at.every((t, i) => Number.isFinite(t) && t >= cue.start && t < cue.end - 0.15 && (!i || t > at[i - 1]));
  return { at: timed ? at : parts.map(() => cue.start), timed };
}
function style(role) {
  if (role === 'number') return { font: 'heavy', size: 130, color: '#ffffff' };
  if (role === 'suffix') return { font: 'heavy', size: 104, color: '#fff1b0' };
  if (['label', 'subtitle', 'question'].includes(role)) return { font: 'song', size: 60, color: '#ffffff' };
  if (['left', 'text'].includes(role)) return { font: 'song', size: 74, color: '#ffffff' };
  return { font: 'song', size: role === 'unit' ? 70 : 78, color: '#fff1b0' };
}
function check(ok, msg) {
  if (!ok) throw Error('autoGroups: ' + msg);
}
// Resolve the word before choosing layout. Keep all speech, even filler and line breaks.
const filler = /^(?:这个|那个|就是|选的是(?:一个)?|选的就是一个|然后|咱们|你像这个|一个|[的了啊呢呀吧]+)$/u;
function focusChoice(text, pick) {
  const { focus } = pick;
  check(
    typeof focus === 'string' && focus.trim() && focus.length <= 12 && !/[<>\r\n]/.test(focus) && !filler.test(focus),
    'expected a concrete focus term'
  );
  const start = text.indexOf(focus);
  check(start >= 0 && start === text.lastIndexOf(focus), 'focus must match exactly once at ' + pick.cueIndex);
  const parts = [text.slice(0, start), focus, text.slice(start + focus.length)].filter(Boolean);
  check(
    parts.every((p) => p.trim()),
    'focus must preserve adjacent whitespace'
  );
  const inline = text.length <= 6 && !text.includes('\n') && pick.compareWith === undefined;
  const preset =
    parts.length === 1 || (parts.length === 3 && parts[2].length <= 2 && text.length <= 14)
      ? 'keyword'
      : parts.length === 3
      ? 'stack'
      : inline || (pick.preset === 'tag' && text.length <= 9 && pick.compareWith === undefined)
      ? 'tag'
      : 'title_subtitle';
  return { ...pick, parts, preset, emphasis: parts.indexOf(focus) };
}
function emphasisStyle(active, zh) {
  return active
    ? { font: 'heavy', size: 104, color: zh ? '#fff1b0' : '#fff1ae', motion: 'pop' }
    : { font: zh ? 'song' : 'sans', size: 56, color: '#ffffff', motion: 'up' };
}
function topic(text) {
  return text.replace(/(?:和|与|对比|vs|[，。！？\s])/giu, '');
}

export function autoGroups(vtt, options, lookup, { syncRecall = false } = {}) {
  check(
    options &&
      ['speech', customer, ma, zhao].includes(options.profile) &&
      Object.keys(options).every((k) => ['profile', 'picks', 'skip', 'picksOnly','pack'].includes(k)),
    'expected speech profile or selected skill'
  );
  const pack=resolvePack(options.pack);
  const { picks = [], skip = [], profile, picksOnly = false } = options;
  check(typeof picksOnly === 'boolean', 'picksOnly must be boolean');
  const valid = (n) => Number.isInteger(n) && !!vtt.cues[n];
  check(Array.isArray(skip) && skip.every(valid) && Array.isArray(picks), 'invalid picks or skip');
  const planned = new Map(),
    existing = readGroups(vtt);
  const blocked = new Set(skip);
  for (const pick of picks) {
    check(
      pick && valid(pick.cueIndex) && !planned.has(pick.cueIndex) && !blocked.has(pick.cueIndex),
      'invalid or repeated cueIndex'
    );
    const { cueIndex, preset, parts, side } = pick;
    check(
      Object.keys(pick).every((k) =>
        ['cueIndex', 'preset', 'parts', 'side', 'y', 'focus', 'compareWith'].includes(k) ||
          (k==='motion' && pack && packs[pack.motion][3].includes(pick.motion))
      ) &&
        [undefined, 'left', 'right', 'center'].includes(side) &&
        (pick.y === undefined || (Number.isFinite(pick.y) && pick.y >= 8 && pick.y <= 92)),
      'invalid pick fields'
    );
    const text = cuePlain(vtt.cues[cueIndex].text);
    if (pick.focus !== undefined) {
      check(
        parts === undefined || (Array.isArray(parts) && parts.join('') === text),
        'focus parts must preserve original text'
      );
      check(
        preset === undefined ||
          (typeof preset === 'string' && (preset === 'keyword' || patterns.some(([p]) => p === preset))),
        'unknown focus template'
      );
      planned.set(cueIndex, focusChoice(text, pick));
      continue;
    }
    check(pick.compareWith === undefined, 'compareWith requires focus on both picks');
    check(
      typeof preset === 'string' &&
        (preset === 'keyword' || patterns.some(([p]) => p === preset)) &&
        Array.isArray(parts) &&
        parts.length >= 2 &&
        parts.length <= groupRoles(preset).length,
      'invalid template or part count'
    );
    check(
      parts.every((p) => typeof p === 'string' && p.trim()) && parts.join('') === cuePlain(vtt.cues[cueIndex].text),
      'parts must preserve original text at ' + cueIndex
    );
    // Older agents may still supply just two slots with a filler lead.
    const lead = /^(?:选的(?:就)?是(?:一个)?|这个|那个|你像这个|包括咱们前面这种|又差了)$/u;
    if (
      ['tag', 'title_subtitle'].includes(preset) &&
      parts.length === 2 &&
      lead.test(parts[0]) &&
      parts[1].length <= 12
    )
      planned.set(cueIndex, focusChoice(text, { ...pick, focus: parts[1] }));
    else planned.set(cueIndex, pick);
  }
  const eligible = (c) =>
    !existing.has(c) && c.end - c.start >= 0.65 && cuePlain(c.text).length <= 24 && !/[<>\r]/.test(cuePlain(c.text));
  for (const [i, choice] of planned) {
    if (choice.compareWith === undefined) continue;
    const j = choice.compareWith,
      prior = planned.get(j),
      first = vtt.cues[j],
      current = vtt.cues[i];
    check(
      prior?.focus &&
        prior.focus !== choice.focus &&
        j < i &&
        first.end <= current.start &&
        current.start - first.end <= 12,
      'comparison needs an earlier nearby distinct focus'
    );
  }
  const specs = [],
    report = [];
  const reserved = vtt.cues.filter((c, i) => existing.has(c) || planned.has(i)).map((c) => c.start);
  const seen = new Set(
    [...existing.keys(), ...Array.from(planned.keys(), (i) => vtt.cues[i])].map((c) => cuePlain(c.text))
  );
  const topics = new Set([...existing.keys()].map((c) => topic(cuePlain(c.text))));
  let last = -Infinity;
  for (const [i, c] of vtt.cues.entries()) {
    if (!eligible(c) || blocked.has(i)) continue;
    const text = cuePlain(c.text);
    if (text.includes('\n') && !planned.get(i)?.focus) continue;
    const choice = planned.get(i) ?? (!picksOnly && inferGroup(text));
    if (!choice || topics.has(topic(text))) continue;
    if (
      !planned.has(i) &&
      (seen.has(text) ||
        c.start - last < 3 ||
        reserved.some((t) => Math.abs(t - c.start) < 3) ||
        /<(?!\d)/.test(c.text))
    )
      continue;
    if (choice.compareWith !== undefined && report.some((r) => r.cueIndex === choice.compareWith)) {
      choice.recall = {
        text: planned.get(choice.compareWith).focus,
        index: choice.emphasis,
        ...(syncRecall ? { sync: true } : {}),
      };
    }
    const { preset, parts, side } = choice;
    const roles = groupRoles(preset);
    const { at, timed } = entrances(c, parts, lookup);
    const zh = profile === customer;
    const align = side ?? (zh ? (specs.length % 2 ? 'right' : 'left') : 'center');
    const emphasis=choice.emphasis ?? (['number_emphasis','model_number'].includes(preset) ? roles.indexOf('number') : 1);
    const elements = parts.map((text, j) => ({
      role: roles[j],
      text,
      at: at[j],
      ...(choice.focus || preset === 'keyword'
        ? emphasisStyle(j === (choice.emphasis ?? 1), zh)
        : zh
        ? style(roles[j])
        : {}),
      ...speakerStyle(profile, j === (choice.emphasis ?? (['number_emphasis','model_number'].includes(preset) ? roles.indexOf('number') : 1)),preset),
      ...(pack ? groupLook(pack,j===emphasis,i):{}),
      ...(pack && j===emphasis && choice.motion ? {motion:choice.motion}:{}),
      ...(!timed ? { motion: 'none' } : {}),
    }));
    specs.push({
      cueIndex: i,
      preset,
      ...(choice.recall ? { recall: choice.recall } : {}),
      elements,
      align,
      x: align === 'left' ? 12 : align === 'right' ? 88 : 50,
      y: choice.y ?? (profile === zhao ? 70 : 68),
      ...(!timed ? { motion: pack?(choice.motion ?? groupLook(pack,true,i).motion):'up', duration: 0.18 } : {}),
      ...(zh ? { exit: 0.09 } : {}),
    });
    topics.add(topic(text));
    report.push({
      cueIndex: i,
      preset,
      ...(choice.focus ? { focus: choice.focus } : {}),
      ...(choice.recall ? { compareWith: choice.compareWith } : {}),
      timing: timed ? 'words' : 'sentence',
    });
    last = c.start;
    seen.add(text);
  }
  if (specs.length) writeGroups(vtt, specs, false);
  return report;
}
