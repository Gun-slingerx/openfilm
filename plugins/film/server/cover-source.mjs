// @ts-check
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from 'openfilm/kernel/server/atomic';
import { trackKind } from './ops.mjs';
import { isTextClipSrc } from './draft-texts.mjs';

/** The same V1 for capturing and identifying a video. Cuts, trims and overlays don't change its sources.
 * @param {import('./ops.mjs').FilmValue | null} value */
export function coverTrack(value) {
  const main = value?.tracks.findLast(track => !track.captions && trackKind(track) !== 'audio'
    && track.clips.some(clip => !isTextClipSrc(clip.src)));
  return { ...main, clips: (main?.clips ?? []).filter(clip => !isTextClipSrc(clip.src)) };
}

/** @param {import('./ops.mjs').FilmValue | null} value */
export const sourcesOf = value => [...new Set(coverTrack(value).clips.map(clip => clip.src))];
const generationFile = (/** @type {string} */ root) => join(root, '.openfilm', 'cover-generation');
export const generationOf = (/** @type {string} */ root) => readFile(generationFile(root), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
});

/** Retire the previous designs without moving any files. Clearing and then reusing even the same media
 * starts a fresh design. Only a successful document edit can retire a generation.
 * @param {string} root @param {import('./ops.mjs').FilmValue | null} before @param {import('./ops.mjs').FilmValue} after */
export async function detachOldCovers(root, before, after) {
  if (!existsSync(join(root, 'covers'))) return;
  const previous = sourcesOf(before);
  if (!previous.length) return;
  const current = new Set(sourcesOf(after));
  if (previous.some(src => current.has(src))) return;
  await mkdir(join(root, '.openfilm'), { recursive: true });
  await writeAtomic(generationFile(root), randomUUID());
  await writeAtomic(join(root, '.openfilm', 'covers.json'), '{"main":null}\n');
}
