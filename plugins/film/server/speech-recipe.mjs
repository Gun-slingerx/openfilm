// Compile model decisions to one ordinary edit plan. No creative cuts are inferred here.
import { cueEscape, cuePlain } from 'openfilm/kernel/webvtt';
import { kindOf } from '../lib/film-doc.mjs';
import { transcript } from './media-analysis.mjs';
import { resolveTracks } from './edit-checks.mjs';

export const recipeGuide = `Shortcut for a talking-head edit: submit {"base":"...","analysis":"...","recipe":{"keep":[["clipId",0,5]],"captions":"transcript","replace":[[0,"corrected text"]],"picks":[{"cueIndex":1,"focus":"关键词"}],"sounds":[[1,"assets/pop.wav",0.25,0]]},"checks":[1]} via edit-plan --plan -. Omit unused fields. Keep uses source seconds. Captions = "transcript" for complete retained sentences or explicit finished [[start,end,text]] for resegmentation. replace, picks and sounds use zero-based FINISHED cue indices. sounds=[cueIndex,file,gain 0..1,optional offset seconds,optional [sourceStart,sourceEnd]]. Optional zoom=[[keepIndex,scale]] for centered 1–1.18x punch-ins on full-frame retained shots. Optional gain (absolute 0..1 on retained video clips, requires keep), styles,regions,profile (speech, zhugo-nongji-koubo, mago-nongji-koubo or zhaojie-nongji-koubo), mainIndex and captionIndex. Use picks:[] for automatic group matches. For manual groups, detached audio or extra tracks use native tracks instead. validateOnly:true checks without writing. After success patch only flagged cues using returned base and analysis.`;

const round = (n) => Math.round(n * 1000) / 1000;
function requireValue(ok, message) {
  if (!ok) throw Error('recipe: ' + message);
}

export async function expandRecipe(plan, rows, assets, sequence, mode) {
  const { recipe: r, ...rest } = plan;
  requireValue(r && typeof r === 'object' && !Array.isArray(r) && !plan.tracks, 'choose recipe or tracks');
  for (const key of Object.keys(r))
    requireValue(
      [
        'gain',
        'zoom',
        'mainIndex',
        'captionIndex',
        'keep',
        'captions',
        'replace',
        'styles',
        'regions',
        'profile',
        'pack',
        'picks',
        'sounds',
      ].includes(key),
      'unknown field ' + key
    );
  requireValue(
    !('gain' in r) || (Array.isArray(r.keep) && Number.isFinite(r.gain) && r.gain >= 0 && r.gain <= 1),
    'gain needs keep and a level between 0 and 1'
  );
  requireValue(!('zoom' in r) || (Array.isArray(r.keep) && Array.isArray(r.zoom)), 'zoom needs keep and a list');
  requireValue(!('sounds' in r) || Array.isArray(r.sounds), 'sounds must be an array');
  const profiles = ['zhugo-nongji-koubo', 'mago-nongji-koubo', 'zhaojie-nongji-koubo'];
  requireValue(!r.profile || r.profile === 'speech' || profiles.includes(r.profile), 'unknown speaker profile');
  const tracks = [];
  let cues;
  if (r.keep || r.captions === 'transcript') {
    const main =
      r.mainIndex === undefined ? resolveTracks({ tracks: [{ role: 'main' }] }, rows).tracks[0].index : r.mainIndex;
    const row = rows[main];
    requireValue(
      Number.isInteger(main) && row?.clips.length && row.clips.every((c) => kindOf(c) === 'video'),
      'select one video track'
    );
    if (r.keep)
      tracks.push({
        index: main,
        keep: r.keep,
        ...(r.gain === undefined ? {} : { gain: r.gain }),
        ...(r.zoom === undefined ? {} : { zoom: r.zoom }),
      });
    if (r.captions === 'transcript') {
      cues = [];
      const sources = new Map();
      const clips = r.keep ? sequence(row, r.keep) : [...row.clips].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
      for (const c of clips) {
        requireValue(!c.reverse && !c.disabled && !row.hidden, 'use explicit captions for hidden or reversed clips');
        const info = await assets.inspect(c.src);
        if (!info.hasAudio) continue;
        if (!sources.has(c.src)) sources.set(c.src, (await transcript(c.src, assets, info.stamp[1])).cues);
        const source = sources.get(c.src);
        requireValue(source.length, 'missing transcript for ' + c.src);
        const [lo = 0, hi = info.duration] = c.time ?? [];
        const time = (t) => round((c.at ?? 0) + (t - lo) / (c.speed ?? 1));
        for (const q of source) {
          if (q.end <= lo || q.start >= hi) continue;
          requireValue(
            q.start >= lo - 0.001 && q.end <= hi + 0.001,
            'cut crosses a sentence at ' + q.start + ', supply finished captions'
          );
          cues.push([time(Math.max(lo, q.start)), time(Math.min(hi, q.end)), cueEscape(cuePlain(q.text))]);
        }
      }
    }
  }
  if (r.captions !== undefined) {
    cues ??= structuredClone(r.captions);
    requireValue(
      Array.isArray(cues) && cues.length && cues.every((q) => Array.isArray(q) && q.length >= 3 && q.length <= 4),
      'expected nonempty caption tuples'
    );
    const seen = new Set();
    for (const [i, text] of r.replace ?? []) {
      requireValue(
        Number.isInteger(i) && cues[i] && !seen.has(i) && typeof text === 'string',
        'invalid replacement ' + i
      );
      seen.add(i);
      cues[i][2] = cueEscape(text);
    }
    const speech = { ...(r.captionIndex === undefined ? { role: 'speech' } : { index: r.captionIndex }), cues };
    // Never restyle an existing track or override the skill's explicit settings.
    if (profiles.includes(r.profile) && r.captionIndex === undefined && !rows.some((row) => row.captions)) {
      const warm = r.profile === 'zhaojie-nongji-koubo';
      if (!r.regions && cues.every((cue) => cue.length === 3)) {
        speech.regions = ['id:talk\nwidth:70%\nlines:2\nregionanchor:50%,100%\nviewportanchor:45%,70%'];
        for (const cue of cues) cue.push('region:talk');
      }
      speech.styles = [
        '::cue { --font: "Songti SC", "STSong", SimSun, serif; --size: 5cqmin; --weight: 600; --color: ' +
          (warm ? '#fffbf3' : '#ffffff') +
          '; --box: transparent; --stroke: .06em; --stroke-color: #241913; --shadow: .025em .055em .10em rgba(16,10,6,.66); }',
      ];
    }
    if (r.styles) speech.styles = r.styles;
    if (r.regions) speech.regions = r.regions;
    if (r.picks !== undefined || r.pack)
      speech.autoGroups = { ...(r.pack ? {pack:r.pack} : {}), profile: r.profile ?? 'speech', picks: r.picks ?? [], picksOnly: mode === 'fast' };
    tracks.push(speech);
  } else
    requireValue(
      !['replace', 'styles', 'regions', 'picks', 'profile', 'captionIndex'].some((k) => k in r),
      'captions required'
    );
  if (r.sounds?.length) {
    const lanes = [];
    const sounds = r.sounds.map(([i, src, volume, offset = 0, time]) => {
      requireValue(
        Number.isInteger(i) &&
          cues?.[i] &&
          typeof src === 'string' &&
          kindOf({ src }) === 'sound' &&
          Number.isFinite(volume) &&
          volume >= 0 &&
          volume <= 1 &&
          Number.isFinite(offset),
        'invalid sound at cue ' + i
      );
      const at = round(cues[i][0] + offset);
      requireValue(Number.isFinite(at) && at >= 0, 'sound before start');
      if (time !== undefined)
        requireValue(
          Array.isArray(time) && time.length === 2 && time.every(Number.isFinite) && time[0] >= 0 && time[1] > time[0],
          'invalid sound trim at cue ' + i
        );
      return { src, volume, at, ...(time === undefined ? {} : { time }) };
    });
    for (const sound of sounds.sort((a, b) => a.at - b.at)) {
      let lane = lanes.find((l) => l.end <= sound.at);
      if (!lane) {
        lane = { clips: [] };
        lanes.push(lane);
      }
      lane.clips.push(sound);
      const { duration } = await assets.inspect(sound.src);
      const [start, end] = sound.time ?? [0, duration];
      requireValue(end <= duration + 0.001, 'sound trim exceeds asset duration');
      lane.end = round(sound.at + end - start);
    }
    for (const { clips } of lanes) tracks.push({ role: 'new-sfx', clips });
  }
  return { ...rest, tracks };
}
