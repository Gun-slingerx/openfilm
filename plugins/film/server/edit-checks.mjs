import { kindOf } from '../lib/film-doc.mjs';
import { readGroups } from '../lib/caption-groups.mjs';
import { cuePlain, cueSettings, regionSettings } from 'openfilm/kernel/webvtt';

// Resolve against the input revision, before any new caption tracks shift indexes.
export function resolveTracks(plan, rows) {
  return {
    ...plan,
    tracks: plan.tracks.map((edit) => {
      if (edit.role === undefined) return edit;
      const { role, ...rest } = edit;
      if (edit.index !== undefined) throw Error('Choose role or index, not both');
      if (role === 'new-sfx' && edit.clips?.every((c) => kindOf(c) === 'sound')) return rest;
      if (role !== 'main' && role !== 'speech') throw Error('Use main, speech, new-sfx or an explicit index');
      const indices = rows.flatMap((r, i) =>
        (role === 'main' ? r.clips.some((c) => kindOf(c) === 'video') : r.captions) ? [i] : []
      );
      if (indices.length > 1 || (!indices.length && role === 'main'))
        throw Error(role + ' needs explicit track index. Candidates: ' + indices.join(','));
      if (role === 'speech' && !edit.cues && !edit.patchCues && !edit.patchGroups && !edit.autoGroups) throw Error('speech requires cues');
      return { ...rest, index: indices[0] };
    }),
  };
}

export function captionChecks(vtt, warnings, risks) {
  const regions = new Map(
    vtt.regions.map((b) => {
      const r = regionSettings(b);
      return [r.id, r];
    })
  );
  const groups = vtt.notes ? readGroups(vtt) : new Map();
  for (const c of vtt.cues) {
    const group = groups.get(c);
    if (group && (group.x < 8 || group.x > 92 || group.y < 10 || group.y > 88)) {
      warnings.push('Check animated group near edge at ' + c.start);
      risks.push(c.start);
    }
    const lines = cuePlain(c.text ?? '').split('\n');
    if (lines.length > 2 || lines.some(line => [...line].reduce((n,ch) => n + (ch.charCodeAt(0) < 128 ? 0.55 : 1), 0) > 18)) {
      warnings.push('Check caption wrapping at ' + c.start);
      risks.push(c.start);
    }
    const settings = cueSettings(c.settings);
    const r = regions.get(settings.region);
    const pair = (v) => v?.split(',').map((x) => parseFloat(x));
    const [x, y] = pair(r?.viewportanchor) ?? [parseFloat(settings.position ?? '50%'), parseFloat(settings.line)];
    const [anchor] = pair(r?.regionanchor) ?? [50];
    const width = parseFloat(r?.width ?? settings.size ?? '0');
    const left = x - (width * anchor) / 100;
    if (
      (settings.region && !r) ||
      left < 0 ||
      left + width > 100 ||
      ((r?.viewportanchor || settings.line?.endsWith('%')) && (y < 4 || y > 96))
    ) {
      warnings.push('Caption placement risk at ' + c.start);
      risks.push(c.start);
    }
  }
}

// A detached soundtrack with the exact source and trim of a video should remain aligned.
export function syncChecks(before, after, errors) {
  const active = (value) => value.tracks.filter((r) => !r.hidden).flatMap((r) => r.clips.filter((c) => !c.disabled));
  const key = (c) => JSON.stringify([c.src, c.time, c.at ?? 0, c.speed ?? 1]);
  const old = active(before),
    next = active(after);
  const linked = new Set(
    old.filter((c) => c.sound && old.some((v) => kindOf(v) === 'video' && key(v) === key(c))).map((c) => c.src)
  );
  for (const src of linked) {
    const video = next
      .filter((c) => c.src === src && kindOf(c) === 'video')
      .map(key)
      .sort();
    const audio = next
      .filter((c) => c.src === src && c.sound)
      .map(key)
      .sort();
    if (JSON.stringify(video) !== JSON.stringify(audio))
      errors.push('Detached audio out of sync. Match source trims, offsets and speed: ' + src);
  }
}
