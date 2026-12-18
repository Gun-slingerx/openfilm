import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createReadStream } from 'node:fs';
import { writeFile, readdir, mkdtemp, rm, cp } from 'node:fs/promises';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';

const cli = fileURLToPath(new URL('../../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
const exec = promisify(execFile);
// Preserve a short natural pause on each side of detected silence.
// The whole source stays on disk and every cut is a normal editable time range.
export function keepRanges(start, end, silences) {
  const ranges = [];
  let cursor = start;
  for (const [left, right] of silences) {
    const before = Math.round((left + 0.14) * 1000) / 1000;
    const after = Math.round((right - 0.14) * 1000) / 1000;
    if (before <= cursor + 0.25 || after >= end - 0.25 || after <= before) continue;
    ranges.push([cursor, before]);
    cursor = after;
  }
  ranges.push([cursor, end]);
  return ranges;
}

async function pauses(root, src, ms, signal, env) {
  if (!ms) return [];
  const { stderr } = await exec(
    'ffmpeg',
    [
      '-nostdin',
      '-hide_banner',
      '-nostats',
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      'mov',
      '-i',
      src,
      '-vn',
      '-af',
      'silencedetect=noise=-38dB:d=' + ms / 1000,
      '-f',
      'null',
      '-',
    ],
    { cwd: root, signal, env, maxBuffer: 8388608, timeout: 1800000 }
  ).catch((e) => {
    if (e.stderr?.includes('does not contain any stream')) return { stderr: '' };
    throw e;
  });
  const spans = [];
  let from;
  for (const match of stderr.matchAll(/silence_(start|end): ([0-9.]+)/g)) {
    if (match[1] === 'start') from = Number(match[2]);
    else if (from != null) {
      spans.push([from, Number(match[2])]);
      from = null;
    }
  }
  return spans;
}
export async function assemble(root, videos, style, signal, env = process.env) {
  const clips = [];
  let at = 0;
  for (const src of videos) {
    const { stdout } = await exec(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-format_whitelist',
        'mov',
        '-show_entries',
        'format=duration',
        '-of',
        'csv=p=0',
        src,
      ],
      { cwd: root, signal, env, timeout: 30000 }
    );
    const start = style.head / 1000,
      end = (Math.floor(Number(stdout) * 1000) - style.tail) / 1000;
    if (!(end > start + 0.1)) throw Error('clip too short');
    for (const [left, right] of keepRanges(start, end, await pauses(root, src, style.pause, signal, env))) {
      clips.push({
        at,
        id: 'shot-' + (clips.length + 1),
        src,
        volume: style.volume / 100,
        time: [left, right],
      });
      at = Math.round((at + right - left) * 1000) / 1000;
    }
  }
  if (!clips.length) throw Error('no video');
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [{ clips }] }), {
    flag: 'wx',
  });
}

export async function fingerprint(root) {
  const h = createHash('sha256');
  async function walk(dir) {
    const entries = await readdir(join(root, dir), { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === '.DS_Store' || e.name === '.git' || e.name === '.openfilm') continue;
      const path = join(dir, e.name);
      if (e.isDirectory()) await walk(path);
      else if (e.isFile()) {
        const part = createHash('sha256');
        for await (const buf of createReadStream(join(root, path))) part.update(buf);
        h.update(JSON.stringify([path, part.digest('hex')]));
      } else throw Error('unsupported project link');
    }
  }
  await walk('');
  return h.digest('hex');
}

// Render a private snapshot so Studio history, autosave and render output cannot mutate approved input.
export async function renderJob(root, approved, signal, send, env = process.env) {
  const hash = await fingerprint(root);
  if (approved && hash !== approved) throw Error('revision');
  const temp = await mkdtemp(root + '-render-');
  try {
    const cwd = join(temp, 'project');
    await cp(root, cwd, {
      recursive: true,
      mode: 2,
      filter: (path) => !['.git', '.openfilm', '.DS_Store'].includes(path.split('/').pop()),
    });
    if ((await fingerprint(cwd)) !== hash) throw Error('revision');
    const file = join(temp, 'video.mp4');
    await exec(process.execPath, [cli, 'render', '--out', file, ...(approved ? [] : ['--scale', '0.5'])], {
      cwd,
      signal,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 7200000,
      maxBuffer: 16777216,
    });
    if ((await fingerprint(root)) !== hash) throw Error('revision');
    await send(file, hash);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function selfTest(dir, signal, env) {
  const root = await mkdtemp(join(dir, 'test-'));
  try {
    await exec(
      'ffmpeg',
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=90x160:d=0.4', '-f', 'lavfi', '-i', 'sine=d=0.4', 'test.mp4'],
      { cwd: root, signal, env, timeout: 15000 }
    );
    await assemble(root, ['test.mp4'], { head: 0, tail: 0, pause: 800, volume: 100 }, signal, env);
    await renderJob(
      root,
      null,
      signal,
      async (file) => {
        const { stdout } = await exec(
          'ffprobe',
          ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file],
          { signal, env, timeout: 15000 }
        );
        if (stdout.trim() !== 'h264') throw Error('codec');
      },
      env
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
