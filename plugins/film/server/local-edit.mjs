import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { cueEscape, cuePlain, readVtt, writeVtt, vttSeconds, vttTime } from 'openfilm/kernel/webvtt';
import { readGroups, transferGroups } from '../lib/caption-groups.mjs';
import { kindOf } from '../lib/film-doc.mjs';
import { revOf } from './film.mjs';

const round = (t) => Math.round(t * 1000) / 1000;
const at = (c) => c.at ?? 0;
const simple = (c) =>
  c && kindOf(c) === 'video' && !c.disabled && !c.reverse && (c.speed ?? 1) === 1 && c.time?.length === 2;
function fail(field, expected, actual) {
  throw Error(JSON.stringify({ field, expected, actual: actual ?? null }));
}
const times = /<((?:\d+:)?\d{2}:\d{2}\.\d{3})>/g;
function shift(c, delta) {
  return {
    ...c,
    start: round(c.start + delta),
    end: round(c.end + delta),
    text: c.text.replace(times, (_, stamp) => '<' + vttTime(vttSeconds(stamp) + delta) + '>'),
  };
}
async function speech(src, assets) {
  const name = basename(src, extname(src)) + '.vtt';
  for (const path of [join(dirname(src), name), join('assets/transcripts', name)]) {
    try {
      const body = await readFile(assets.path(path), 'utf8');
      await assets.inspect(path);
      return readVtt(body).cues;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return [];
}
// Word timestamps delimit partial utterances. Never copy a whole sentence across a cut.
function phrases(cues, from, to) {
  const result = [];
  for (const c of cues) {
    if (c.start >= to || c.end <= from) continue;
    let start = c.start;
    const parts = c.text.split(times);
    for (let i = 0; i < parts.length; i += 2) {
      const end = i + 1 < parts.length ? vttSeconds(parts[i + 1]) : c.end;
      if (start >= from && start < to && end > start) {
        const text = cuePlain(parts[i]);
        const prev = result.at(-1);
        if (text && prev && prev.end === start && start !== c.start && !/[，。！？；,.!?]$/.test(prev.text)) {
          prev.text += text;
          prev.end = Math.min(to, end);
        } else if (text.trim()) result.push({ start, end: Math.min(to, end), text });
      }
      start = end;
    }
  }
  // Attach very brief interjections to contiguous speech where possible.
  for (let i = result.length - 1; i > 0; i--) {
    const a = result[i - 1],
      b = result[i];
    if (b.end - b.start < 0.3 && a.end === b.start) {
      a.text += b.text;
      a.end = b.end;
      result.splice(i, 1);
    }
  }
  return result;
}

export async function inspectLocal(value, assets, base) {
  const gaps = [],
    tracks = [],
    cache = new Map();
  for (const [index, row] of value.tracks.entries()) {
    tracks.push({
      index,
      captions: row.captions?.src,
      clips: row.clips.map((c) => [c.id, at(c), c.time, c.src]),
    });
    if (row.hidden) continue;
    for (const [i, c] of row.clips.entries()) {
      if (!simple(c)) continue;
      const prev = row.clips[i - 1];
      if (
        prev
          ? !simple(prev) || prev.src !== c.src || round(at(prev) + prev.time[1] - prev.time[0]) !== at(c)
          : at(c) !== 0
      )
        continue;
      const from = prev?.time[1] ?? 0,
        to = c.time[0];
      if (to <= from) continue;
      if (!cache.has(c.src)) cache.set(c.src, await speech(c.src, assets));
      const words = phrases(cache.get(c.src), from, to);
      const id = revOf(JSON.stringify([base, index, c.id, from, to, words]));
      gaps.push({
        id,
        index,
        before: c.id,
        at: at(c),
        from,
        to,
        duration: round(to - from),
        sample: words
          .map((w) => w.text)
          .join(' ')
          .slice(0, 180),
        words,
      });
    }
  }
  return { base, tracks, gaps };
}

export async function spliceLocal(value, assets, base, op) {
  const pending = new Map(),
    before = structuredClone(value);
  const { gaps } = await inspectLocal(value, assets, base);
  const gap = gaps.find((g) => g.id === op.gap);
  const restore = op.action === 'restore-range',
    remove = op.action === 'remove-range';
  if (!restore && !remove && op.action !== 'insert-range')
    fail('action', 'restore-range, insert-range or remove-range', op.action);
  if (restore && !gap) fail('gap', 'current inspect-edit gap id', op.gap);
  const allowed = restore
    ? ['action', 'gap', 'captions']
    : remove
    ? ['action', 'at', 'end']
    : ['action', 'at', 'clip', 'from', 'to', 'captions'];
  for (const key of Object.keys(op)) if (!allowed.includes(key)) fail(key, allowed, key);
  const pos = restore ? gap.at : op.at;
  const target = restore ? gap.before : op.clip;
  const matches = before.tracks.flatMap((r, i) =>
    r.clips.filter((c) => c.id === target && simple(c) && !r.hidden).map((c) => ({ c, i }))
  );
  if (!remove && matches.length !== 1) fail('clip', 'one visible normal speed video', target);
  const source = matches[0]?.c;
  const from = restore ? gap.from : op.from,
    to = restore ? gap.to : op.to;
  const valid = (t) => Number.isFinite(t) && t >= 0 && round(t) === t;
  if (!valid(pos) || (remove ? !valid(op.end) || op.end <= pos : !valid(from) || !valid(to) || to <= from))
    fail('range', 'positive interval in seconds, millisecond precision', op);
  const delta = round(remove ? pos - op.end : to - from);
  if (
    !remove &&
    !restore &&
    !before.tracks[matches[0].i].clips.some(
      (c) => at(c) === pos || (simple(c) && round(at(c) + c.time[1] - c.time[0]) === pos)
    )
  )
    fail('at', 'existing cut on video track', pos);
  const rows = value.tracks;
  const captions = rows.flatMap((r, i) => (r.captions ? [i] : []));
  const cap = op.captions === false ? null : op.captions ?? (captions.length === 1 ? captions[0] : null);
  if (!remove && op.captions !== false && (captions.length > 1 || op.captions !== undefined) && !captions.includes(cap))
    fail('captions', captions, cap);
  const added =
    !remove && cap !== null ? (restore ? gap.words : phrases(await speech(source.src, assets), from, to)) : [];
  if (!remove && cap !== null && !added.length && op.captions !== false)
    fail('captions', 'transcript required or explicitly false for silent footage', cap);
  const counts = {
    shiftedClips: 0,
    stationarySounds: 0,
    shiftedSounds: 0,
    removedClips: 0,
    shiftedCues: 0,
    addedCues: added.length,
    removedCues: 0,
    groups: 0,
  };
  for (const [index, row] of rows.entries()) {
    const clips = [];
    for (const c of row.clips) {
      if (at(c) < (remove ? op.end : pos)) {
        const end = round(
          at(c) + ((c.time?.[1] ?? (await assets.inspect(c.src)).duration) - (c.time?.[0] ?? 0)) / (c.speed ?? 1)
        );
        if (!Number.isFinite(end)) fail('clip.duration', 'known duration', c.id);
        if (remove && at(c) >= pos && end <= op.end) {
          counts.removedClips++;
          continue;
        }
        if (kindOf(c) === 'sound') counts.stationarySounds++;
        if (end > pos) fail('clip', 'split crossing clip before ripple', c.id);
      } else {
        c.at = round(at(c) + delta);
        counts.shiftedClips++;
        if (kindOf(c) === 'sound') counts.shiftedSounds++;
      }
      clips.push(c);
    }
    if (!remove) {
      const template =
        index === matches[0].i
          ? source
          : before.tracks[index].clips.find(
              (c) =>
                c.sound &&
                c.src === source.src &&
                at(c) === at(source) &&
                JSON.stringify(c.time) === JSON.stringify(source.time)
            );
      if (template)
        clips.push({
          ...structuredClone(template),
          id: 'insert-' + randomUUID(),
          at: pos,
          time: [from, to],
        });
    }
    row.clips = clips.sort((a, b) => at(a) - at(b));
    if (!row.captions) continue;
    const vtt = readVtt(await readFile(assets.path(row.captions.src), 'utf8'));
    const groups = readGroups(vtt),
      removed = new Set(),
      cues = [];
    const settings = vtt.cues.find((c) => !groups.has(c))?.settings ?? '';
    for (const c of vtt.cues) {
      if (c.end <= pos) cues.push(c);
      else if (c.start >= (remove ? op.end : pos)) {
        cues.push(shift(c, delta));
        counts.shiftedCues++;
      } else if (remove && c.start >= pos && c.end <= op.end) {
        removed.add(c.id);
        counts.removedCues++;
      } else fail('cue', 'split crossing caption before ripple', c.id || c.start);
    }
    if (index === cap)
      for (const w of added)
        cues.push(shift({ ...w, text: cueEscape(w.text), settings, id: 'added-' + randomUUID() }, pos - from));
    const next = transferGroups({ ...vtt, cues: cues.sort((a, b) => a.start - b.start) }, removed, new Map());
    const parsed = readVtt(writeVtt(next)),
      resolved = readGroups(parsed);
    if (
      parsed.cues.length !== cues.length ||
      parsed.cues.some(
        (c, i) =>
          c.id !== cues[i].id ||
          c.text !== cues[i].text ||
          c.settings !== cues[i].settings ||
          round(c.start) !== round(cues[i].start) ||
          round(c.end) !== round(cues[i].end)
      )
    )
      fail('captions', 'lossless WebVTT round trip', index);
    const byId = new Map([...resolved].map(([c, g]) => [c.id, g]));
    for (const [cue, g] of groups)
      if (!removed.has(cue.id) && JSON.stringify(byId.get(cue.id)) !== JSON.stringify(g))
        fail('group', 'preserve layout and animation', cue.id);
    counts.groups += resolved.size;
    if (writeVtt(next) !== writeVtt(vtt)) {
      row.captions.src = 'captions/plan-' + randomUUID() + '.vtt';
      pending.set(row.captions.src, next);
    }
  }
  if (remove && !counts.removedClips) fail('range', 'include at least one complete clip', op);
  return { value, pending, delta, pos, counts };
}
