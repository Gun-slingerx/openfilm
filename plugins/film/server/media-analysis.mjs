// Local measurements are hints, not classifications. Never infer that a quiet shot is disposable.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, dirname, extname, join, relative } from 'node:path';
import { mkdir, readFile, writeFile, rename, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { readVtt, cuePlain } from 'openfilm/kernel/webvtt';
import { kindOf } from '../lib/film-doc.mjs';
import { loadScan } from './scan-cache.mjs';
import { revOf } from './film.mjs';

const run = promisify(execFile);
const sec = (t) => Math.round(t * 1000) / 1000;
const width = 160,
  height = 144,
  stride = width * height * 3;
async function ff(args) {
  const { stdout } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '2', ...args], {
    encoding: 'buffer',
    timeout: 90000,
    maxBuffer: 20 * 1024 * 1024,
  });
  return stdout;
}

export function gaps(cues, duration) {
  const out = [];
  let at = 0;
  for (const c of [...cues].sort((a, b) => a.start - b.start)) {
    if (c.start > duration || c.end <= 0) continue;
    if (c.start - at >= 0.3) out.push([at, c.start]);
    at = Math.max(at, c.end);
  }
  if (duration - at >= 0.3 || !cues.length) out.push([at, duration]);
  return out;
}

function measure(samples) {
  const levels = [];
  for (let i = 0; i < samples.length; i += 3200) {
    let power = 0,
      peak = 0;
    const end = Math.min(i + 3200, samples.length);
    for (let j = i; j < end; j += 2) {
      const v = samples.readInt16LE(j) / 32768;
      power += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    levels.push([
      Math.round(10 * Math.log10(Math.max(1e-10, (power * 2) / (end - i)))),
      Math.round(20 * Math.log10(Math.max(1e-5, peak))),
    ]);
  }
  return levels;
}

async function scanSource(file, info, folder, key, cues) {
  const { duration, hasAudio } = info;
  const changes = [],
    levels = [],
    sheets = [];
  let previous;
  // Bound decoded buffers even with long 4K footage. Each sheet covers at most 90 seconds.
  for (let begin = 0; begin < duration - 0.001; begin += 90) {
    const span = Math.min(90, duration - begin);
    const input = ['-ss', String(begin), '-i', file, '-t', String(span)];
    const args = [
      ...input,
      '-an',
      '-vf',
      `fps=2:round=up,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      '-',
    ];
    const bytes =
      process.platform === 'darwin' ? await ff(['-hwaccel', 'videotoolbox', ...args]).catch(() => ff(args)) : await ff(args);
    const n = Math.floor(bytes.length / stride);
    if (!n && span >= 0.5) throw Error('No picture samples');
    if (hasAudio) {
      const bins = measure(await ff([...input, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']));
      for (let i = 0; i < Math.ceil(span * 5); i++) levels.push(bins[i] ?? null);
    }
    const picks = new Set();
    for (let i = 0; i < n; i++) {
      const frame = bytes.subarray(i * stride, (i + 1) * stride);
      let delta = 0;
      if (previous) for (let j = 0; j < stride; j += 12) delta += Math.abs(frame[j] - previous[j]);
      const score = Math.round((delta * 12) / stride);
      changes.push([begin + i / 2, score]);
      if (i % 4 === 0 || i === n - 1 || score >= 12) picks.add(i);
      previous = frame;
    }
    // Keep the boundaries and centre of a demonstration even when shorter than the sampling grid.
    for (const [a,b] of gaps(cues,duration)) {
      for (const t of [a,(a+b)/2,b-.1]) if (t >= begin && t < begin+span) picks.add(Math.floor((t-begin)*2));
    }
    const indices = [...picks].filter((i) => i < n).sort((a, b) => a - b);
    for (let i = 0; i < indices.length; i += 36) {
      const page = indices.slice(i, i + 36);
      const path = join(folder, key + '-' + sheets.length + '.jpg');
      const tmp = path + '.' + randomUUID();
      try {
        await writeFile(tmp, Buffer.concat(page.map((j) => bytes.subarray(j * stride, (j + 1) * stride))));
        await ff([
          '-f',
          'rawvideo',
          '-pixel_format',
          'rgb24',
          '-video_size',
          width + 'x' + height,
          '-i',
          tmp,
          '-vf',
          `tile=${Math.min(6, page.length)}x${Math.ceil(page.length / 6)}`,
          '-frames:v',
          '1',
          '-q:v',
          '3',
          '-y',
          tmp + '.jpg',
        ]);
        await rename(tmp + '.jpg', path);
      } finally {
        await Promise.all([tmp, tmp + '.jpg'].map((p) => rm(p, { force: true })));
      }
      sheets.push({ file: basename(path), seconds: page.map((j) => begin + j / 2) });
    }
  }
  return {levels, changes, sheets};
}

// ASR may arrive later. Recompute protected intervals without decoding the video twice.
function classify({levels,changes,sheets}, {duration,hasAudio}, cues) {
  const silent = [];
  let from;
  for (let i = 0; i <= levels.length; i++) {
    if (levels[i] && levels[i][0] < -42) from ??= i;
    else if (from != null) {
      if (i - from >= 4) silent.push([from / 5, Math.min(duration, i / 5)]);
      from = undefined;
    }
  }
  const zones = gaps(cues, duration).map(([a, b]) => {
    const bins = levels.slice(Math.floor(a * 5), Math.ceil(b * 5));
    const motion = changes.some(([t, s]) => t >= a - 0.5 && t <= b + 0.5 && s >= 4);
    const sound = bins.some((x) => x && (x[0] > -36 || x[1] > -20));
    const reason = !cues.length
      ? 'untranscribed'
      : sound
      ? 'sound'
      : motion
      ? 'movement'
      : !hasAudio || bins.includes(null) || b - a >= 2
      ? 'uncertain'
      : 'quiet-review';
    return [a, b, reason];
  });
  // Long quiet stretches inside coarse ASR segments can also contain demonstrations.
  for (const [a, b] of silent) if (changes.some(([t, s]) => t >= a && t <= b && s >= 4)) zones.push([a, b, 'silent-motion']);
  return {
    zones,
    silent,
    sheets,
    sceneCandidates: changes.filter(([, s]) => s >= 12).map(([t]) => t),
    soundEvents: levels.flatMap((x, i) => (x && levels[i - 1] && x[1] > -22 && x[0] - levels[i - 1][0] >= 10 ? [i / 5] : [])),
    peakDb: levels.reduce((v, x) => (x ? Math.max(v, x[1]) : v), -100),
  };
}

export async function transcript(src, assets, mtime) {
  const name = basename(src, extname(src)) + '.vtt';
  for (const candidate of [dirname(src) + '/' + name, 'assets/transcripts/' + name]) {
    const path = assets.path(candidate);
    if (!((await stat(path).catch(() => null))?.mtimeMs >= mtime)) continue;
    const body = await readFile(path, 'utf8').catch(() => null);
    if (body) return { path: candidate, digest: revOf(body), cues: readVtt(body).cues, body };
  }
  return { cues: [] };
}

export async function analyze(root, film, assets, base, scope = process.env.CUTFLOW_SCAN_SCOPE, warm = false) {
  const folder = join(root, '.openfilm', 'cache', 'analysis');
  await mkdir(folder, { recursive: true });
  const speechMode = !warm && process.env.CUTFLOW_SPEECH_ENGINE === '1';
  const timings = new Map();
  const sources = new Map(),
    guards = [],
    tracks = [],
    versions = [];
  for (const [index, row] of film.value.tracks.entries()) {
    const track = { index, locked: row.locked, hidden: row.hidden, muted: row.muted, captions: row.captions?.src, clips: [] };
    tracks.push(track);
    for (const clip of row.clips) {
      const { id, src, time, at, speed, disabled } = clip;
      track.clips.push({ id, src, time, at, speed, disabled });
      if (kindOf(clip) !== 'video' || disabled || row.hidden || (assets.originals && !assets.originals.has(src))) continue;
      const info = await assets.inspect(src);
      if (!sources.has(src)) {
        const vtt = await transcript(src, assets, info.stamp[1]);
        const file = assets.path(src);
        const {key,scan:raw,hit} = await loadScan(root,folder,file,info,scope,
          (dir,id) => scanSource(file, info, dir, id, vtt.cues));
        const scan = classify(raw,info,vtt.cues);
        versions.push([key,vtt.digest]);
        if (speechMode) timings.set(src, { vtt: vtt.body, motion: raw.changes });
        sources.set(src, {
          ...scan,
          cacheHit: hit,
          src,
          duration: info.duration,
          video: info.video,
          hasAudio: info.hasAudio,
          transcript: vtt.path,
          speech: vtt.cues.map((c) => [c.start, c.end, cuePlain(c.text)]),
        });
      }
      const [lo = 0, hi = info.duration] = time ?? [];
      for (const [a, b, reason] of sources.get(src).zones) {
        const start = Math.max(a, lo),
          end = Math.min(b, hi);
        if (end > start) guards.push({ id: 'g' + guards.length, index, clip: id, start: sec(start), end: sec(end), reason });
      }
    }
  }
  const token = revOf(JSON.stringify([base, versions, guards]));
  if (warm) return {sources,guards,token,lines:[]};
  const lines = [JSON.stringify({ base, analysis: token, stage: film.value.stage, tracks, originals: assets.originals ? [...assets.originals] : undefined })];
  let remaining = 16000;
  for (const { zones, sheets, speech, ...s } of sources.values()) {
    const detail = join(folder, revOf(token + s.src) + '.json');
    await writeFile(detail, JSON.stringify({ ...s, speech, zones, sheets }));
    const { silent, sceneCandidates, soundEvents, ...meta } = s;
    const excerpt = [];
    for (const cue of speech) {
      const size = JSON.stringify(cue).length;
      if (size > remaining || excerpt.length >= 120) break;
      remaining -= size;
      excerpt.push(cue);
    }
    lines.push(
      JSON.stringify({
        ...meta,
        silent: silent.slice(0, 30),
        sceneCandidates: sceneCandidates.slice(0, 24),
        soundEvents: soundEvents.slice(0, 24),
        sheets: sheets.slice(0, 3).map((x) => ({ ...x, file: relative(root, join(folder, x.file)) })),
        speech: speechMode ? speech : excerpt,
        ...(speechMode ? { ...timings.get(s.src), silent, sceneCandidates, soundEvents } : {}),
        totalCues: speech.length,
        detail: relative(root, detail),
      })
    );
  }
  if (!speechMode && guards.length > 60) {
    const list = join(folder, token + '-guards.json');
    await writeFile(list, JSON.stringify(guards));
    lines.push(JSON.stringify({ guards: guards.slice(0, 60), total: guards.length, allGuards: relative(root, list) }));
  } else lines.push(JSON.stringify({ guards }));
  return { lines, guards, token, sources };
}

// Check source seconds, never finished timeline offsets. Linked sound-only rows must follow picture cuts.
export function guardPlan(film, plan, report) {
  if (plan.analysis !== report.token)
    throw Error('Missing or stale analysis. Run openfilm analyze-media and use its base and analysis.');
  const released = new Set();
  for (const { id, reason } of plan.reviewed ?? []) {
    const g = report.guards.find((g) => g.id === id);
    if (!g || typeof reason !== 'string' || !reason.trim()) throw Error('Expected reviewed guard id and reason');
    if (g.reason === 'untranscribed') throw Error('Missing transcript: transcribe before trimming or keep the whole shot.');
    released.add(id);
  }
  const edits = new Map(plan.tracks.filter((e) => e.index !== undefined).map((e) => [e.index, e]));
  const missed = [];
  for (const g of report.guards) {
    const edit = edits.get(g.index);
    if (!edit || released.has(g.id)) continue;
    if (edit.gain === 0 && film.value.tracks[g.index].clips.find(c => c.id === g.clip)?.volume !== 0) throw Error('Protected source audio: ' + g.id);
    const clip = film.value.tracks[g.index].clips.find((c) => c.id === g.clip);
    const ranges = edit.keep
      ? edit.keep.filter(([id]) => id === g.clip).map(([, a, b]) => [a, b])
      : (edit.clips ?? [])
          .filter(
            (c) =>
              c.id === g.clip &&
              c.src === clip.src &&
              kindOf(c) === 'video' &&
              !c.disabled &&
              (clip.volume === 0 || c.volume !== 0) &&
              !!c.reverse === !!clip.reverse
          )
          .map((c) => c.time ?? [0, Infinity]);
    let end = g.start;
    for (const [a, b] of ranges.sort((x, y) => x[0] - y[0])) if (a <= end + 0.001) end = Math.max(end, b);
    if (end < g.end - 0.001) missed.push(g.id + ' ' + g.clip + ' ' + g.start + '–' + g.end + ' ' + g.reason);
  }
  if (missed.length) throw Error('Protected source intervals missing. Keep these ranges: ' + missed.slice(0, 12).join(', '));
}
