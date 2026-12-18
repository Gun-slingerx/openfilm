import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timelineMedia, relatedKind, relatedMatches } from './timeline-media.ts';
import type { MediaListing, WorkspaceResource } from './workspace-resources.ts';

function file(path: string, kind: WorkspaceResource['kind'] = 'video'): WorkspaceResource {
  return { path, kind, name: path.split('/').pop()!, dir: '', mtimeMs: 1, size: 8 };
}
const demo = (...files: WorkspaceResource[]): MediaListing => ({ dir: 'assets', files, dirs: [], pages: [] });
const defaults = { sources: [], generated: () => false };
test('unused local takes stay visible and sibling filenames never imply ownership', () => {
  const pool = demo(
    file('assets/a.mp4'),
    file('assets/b.mp4'),
    file('../../assets/a.mp4'),
    file('../tl-x/assets/test 2.mp4')
  );
  const first = timelineMedia(pool, { ...defaults, sources: ['./assets/a.mp4', '../tl-x/assets/test%202.mp4?v=2'] });
  assert.deepEqual(
    first.listing.files.map((f) => f.path),
    ['assets/a.mp4', 'assets/b.mp4', '../tl-x/assets/test 2.mp4']
  );
  assert.deepEqual(
    first.others.map((f) => f.path),
    ['../../assets/a.mp4']
  );
  assert.equal(first.uses.has('../../assets/a.mp4'), false);
  assert.equal(timelineMedia(pool, defaults).listing.files.length, 2);
  assert.equal(pool.files.length, 4);
});
test('original recordings, made videos, library effects, captions and user folders', () => {
  const pool = demo(
    file('assets/record.wav', 'audio'),
    file('assets/new.mp4'),
    file('assets/fx.wav', 'audio'),
    file('captions/plan.vtt', 'other'),
    file('assets/audio/sfx/plop.wav', 'audio')
  );
  pool.dirs = ['audio', 'audio/sfx', 'takes', 'empty'];
  pool.made = ['empty'];
  const out = timelineMedia(pool, { sources: [], generated: (f) => ['new.mp4', 'fx.wav'].includes(f.name) });
  assert.deepEqual(
    [...out.related],
    pool.files.slice(1).map((f) => f.path)
  );
  assert.deepEqual(out.listing.dirs, ['takes', 'empty']);
  assert.equal(
    timelineMedia(pool, { ...defaults, roles: { 'assets/record.wav': 'related' } }).related.has('assets/record.wav'),
    true
  );
  assert.equal(timelineMedia(pool, defaults).related.has('assets/record.wav'), false);
});
test('distinct same-name effects stay separate, aliases combine counts and the revealed file wins', () => {
  const pool = demo(...['assets/sfx/a.wav', 'assets/sfx/b.wav', 'assets/music/a.wav'].map((p) => file(p, 'audio')));
  const [a, b, c] = pool.files.map((f) => f.path) as [string, string, string];
  const opts = { ...defaults, identities: { [a]: 'same', [b]: 'same', [c]: 'different' }, sources: [a, a, b] };
  const view = timelineMedia(pool, opts);
  assert.deepEqual([...view.related], [a, c]);
  assert.equal(view.uses.get(a), 3);
  assert.deepEqual([...timelineMedia(pool, { ...opts, reveal: b }).related], [b, c]);
});
test('linked sounds share a tile by target without merging original footage', () => {
  const link = { to: '/example/sfx/pop.wav' };
  const pool = demo(
    { ...file('assets/a.wav', 'audio'), link },
    { ...file('assets/b.wav', 'audio'), link },
    file('assets/a.mp4')
  );
  assert.equal(timelineMedia(pool, defaults).related.size, 1);
});

test('mixed folders remain reachable without exposing hidden files to folder deletion', () => {
  const pool = demo(file('assets/day/original.mp4'), file('assets/day/scene.vtt','other'));
  pool.dirs = ['day'];
  const view = timelineMedia(pool,defaults);
  assert.deepEqual(view.listing.dirs, ['day']);
  assert.ok(view.foldersWithRelated.has('assets/day'));
  assert.deepEqual([...view.related], ['assets/day/scene.vtt']);
});

test('related category and usage filters intersect, generated audio metadata wins', () => {
  const audio = file('assets/bgm-demo.wav', 'audio');
  assert.equal(relatedKind(audio), '音乐');
  assert.equal(relatedKind(audio, 'sfx'), '音效');
  assert.ok(relatedMatches(audio, 2, '配音', 'used', 'voice'));
  assert.ok(!relatedMatches(audio, 2, '音乐', 'unused'));
  assert.ok(relatedMatches(audio, 0, '音乐', 'unused'));
  assert.ok(!relatedMatches(audio, 0, '字幕', 'unused'));
  assert.equal(relatedKind(file('captions/demo.vtt','other')), '字幕');
  assert.equal(relatedKind(file('assets/stickers/star.png','image')), '贴纸');
  assert.equal(relatedKind(file('assets/transitions/flash.mov')), '转场');
  assert.equal(relatedKind(file('assets/effects/demo.mp4')), '特效');
  assert.equal(relatedKind(file('assets/unknown.wav','audio')), '音频');
});

test('one tile resolves all exact timeline references including URLs and merged aliases', () => {
  const a = file('assets/a b.mp3','audio'), b = file('assets/b.mp3','audio');
  const sources = ['./assets/a%20b.mp3?v=2', 'assets/b.mp3', 'assets/b.mp3'];
  const result = timelineMedia(demo(a,b), { sources, generated:()=>true, identities:{ [a.path]:'same', [b.path]:'same' } });
  assert.deepEqual(result.references(a.path), sources.slice(0,2));
  assert.equal(result.uses.get(a.path),3);
});

test('related directories stay off Home including empty, linked and nested folders', () => {
  const pool = demo(file('assets/image/a.jpg', 'image'), file('assets/cover-references/sub/b.png', 'image'),
    file('assets/transcripts/a.vtt', 'other'), file('assets/image-day/film.mp4'));
  pool.dirs = ['image', 'cover-references', 'cover-references/sub', 'transcripts', 'image-day'];
  pool.made = ['transcripts', 'image'];
  const result = timelineMedia(pool, defaults);
  assert.deepEqual(result.listing.dirs, ['image-day']);
  assert.deepEqual(result.directories, ['cover-references','image','transcripts']);
  assert.deepEqual([...result.related], pool.files.slice(0,3).map(f=>f.path));
  assert.equal(result.directoryOf('assets/cover-references/sub/b.png'), 'cover-references');
  assert.equal(result.directoryOf('../../assets/image/a.jpg'), '');
  const empty = timelineMedia({...demo(), dirs:['image'],linkedDirs:{image:{to:'/demo'}}}, defaults);
  assert.deepEqual(empty.listing.dirs, []);
  assert.deepEqual(empty.directories, ['image']);
});
