import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVtt, writeVtt, cueCss, cueRule, cueSheet, removeCues, inheritedCueRule } from '@openfilm/film/page';
import type { Op } from '@openfilm/film/page';
import { withIds, type Vtt } from '@openfilm/film/page';
import { cueClipId, cueEditOf, cueOf, cueStandIn, keepCue, withCueBlocks } from './caption-blocks.ts';
import type { TimelineTrack } from '@openfilm/film/page';

const A = 'captions/a.vtt', B = 'captions/b.vtt';
const files = new Map<string, Vtt>([
  [A, withIds(readVtt('WEBVTT\n\nSTYLE\n::cue(#c2) { color: #ffd400; }\n\nc1\n00:00:01.000 --> 00:00:02.000\nOne\n\nc2\n00:00:02.000 --> 00:00:03.000\n<00:00:02.000>Two <00:00:02.500>words\n'))],
  [B, withIds(readVtt('WEBVTT\n\nc1\n00:00:05.000 --> 00:00:06.000\nThere\n'))],
]);
const film = { tracks: [{ clips: [], captions: { src: A } }, { clips: [], captions: { src: B } }, { clips: [{ id: 'v', src: 'v.mp4', time: [0, 8] }] }] };
const vttOf = (src: string) => files.get(src) ?? null;
const lines = (v: Vtt) => writeVtt(v).split('\n\n').slice(1);
const id = (src: string, cue: string) => cueClipId(src, cue);

test('a caption track\'s cues are blocks of its row, known by their file and id', () => {
  const rows = withCueBlocks([{ lane: 'doc-0', role: 'mg', index: 1, name: null, kind: 'visual', docIndex: 0, captions: { src: A }, blocks: [] }] as TimelineTrack[], vttOf);
  assert.equal(rows[0]!.text, true);
  assert.deepEqual(rows[0]!.blocks.map((b) => [b.clipId, b.title, b.startMs, b.endMs, b.cue]), [
    [id(A, 'c1'), 'One', 1000, 2000, { src: A, id: 'c1' }],
    [id(A, 'c2'), 'Two words', 2000, 3000, { src: A, id: 'c2' }],
  ]);
  assert.deepEqual(cueOf(id(A, 'c2')), { src: A, id: 'c2' });
  assert.equal(cueOf('v'), null);
});

test('an edit\'s operations on cues leave film.html alone and become the files\' new times, words with them', () => {
  const ops: Op[] = [{ op: 'props', edits: [{ clip: id(A, 'c2'), prop: 'at', value: 4 }, { clip: 'v', prop: 'at', value: 1 }] }];
  const edit = cueEditOf(film, ops, vttOf)!;
  assert.deepEqual(edit.ops, [{ op: 'props', edits: [{ clip: 'v', prop: 'at', value: 1 }] }]);
  assert.deepEqual(edit.files.map((f) => f.src), [A]);
  assert.match(lines(edit.files[0]!.next).join('\n'), /c2\n00:00:04\.000 --> 00:00:05\.000\n<00:00:04\.000>Two <00:00:04\.500>words/);
});

test('a cue cut in two: its words parted at the cut; deleted: gone with its look; moved to another caption track: its look along', () => {
  const cut = cueEditOf(film, [{ op: 'split', clip: id(A, 'c2'), left: { end: 0.5 }, right: { at: 2.5, end: 0.5 } }], vttOf)!;
  assert.deepEqual(cut.files[0]!.next.cues.map((c) => [c.id, c.start, c.end, c.text]), [
    ['c1', 1, 2, 'One'], ['c2', 2, 2.5, '<00:00:02.000>Two'], ['c3', 2.5, 3, '<00:00:02.500>words'],
  ]);
  const gone = cueEditOf(film, [{ op: 'remove', clip: id(A, 'c2') }], vttOf)!;
  assert.deepEqual(gone.files[0]!.next.cues.map((c) => c.id), ['c1']);
  assert.equal(gone.files[0]!.next.styles.join(''), '');
  const moved = cueEditOf(film, [{ op: 'props', edits: [{ clip: id(A, 'c2'), prop: 'track', value: 1 }] }], vttOf)!;
  const [a, b] = [moved.files.find((f) => f.src === A)!.next, moved.files.find((f) => f.src === B)!.next];
  assert.deepEqual(a.cues.map((c) => c.id), ['c1']);
  assert.deepEqual(b.cues.map((c) => [c.id, c.start]), [['c2', 2], ['c1', 5]]);
  assert.match(b.styles.join('\n'), /::cue\(#c2\) \{ color: #ffd400; \}/);
});

test('a cue put over another cuts it short; a clip onto a caption track, or a cue onto a track of clips, is refused', () => {
  const over = cueEditOf(film, [{ op: 'props', edits: [{ clip: id(A, 'c1'), prop: 'at', value: 2.5 }] }], vttOf)!;
  assert.deepEqual(over.files[0]!.next.cues.map((c) => [c.id, c.start, c.end]), [['c2', 2, 2.5], ['c1', 2.5, 3.5]]);
  assert.equal(cueEditOf(film, [{ op: 'props', edits: [{ clip: 'v', prop: 'track', value: 0 }] }], vttOf), null);
  assert.equal(cueEditOf(film, [{ op: 'props', edits: [{ clip: id(A, 'c1'), prop: 'track', value: 2 }] }], vttOf), null);
  /* an edit that names no cue changes no file */
  assert.deepEqual(cueEditOf(film, [{ op: 'props', edits: [{ clip: 'v', prop: 'at', value: 2 }] }], vttOf)!.files, []);
});

test('copies of cues: pasted from one still in its file, or from one cut since it was copied, with its look', () => {
  const copy = cueEditOf(film, [{ op: 'insert', from: id(A, 'c2'), at: 6, track: 0 }], vttOf)!;
  assert.deepEqual(copy.ops, []);
  const a = copy.files[0]!.next;
  assert.deepEqual(a.cues.map((c) => [c.id, c.start, c.end]), [['c1', 1, 2], ['c2', 2, 3], ['c3', 6, 7]]);
  assert.equal(a.cues[2]!.text, '<00:00:06.000>Two <00:00:06.500>words', 'its words at its new time');
  assert.match(a.styles.join('\n'), /::cue\(#c3\) \{ color: #ffd400; \}/, 'its look with it');
  /* cut, then pasted: from what was kept of it */
  const without = new Map(files);
  without.set(A, { ...files.get(A)!, cues: files.get(A)!.cues.filter((c) => c.id !== 'c2'), styles: [] });
  const kept = new Map([[id(A, 'c2'), { cue: files.get(A)!.cues[1]!, rule: { color: '#ffd400' } }]]);
  const back = cueEditOf(film, [{ op: 'insert', clip: cueStandIn(id(A, 'c2'), 1000) as never, at: 4, track: 0 }], (src) => without.get(src) ?? null, kept)!;
  assert.deepEqual(back.ops, []);
  assert.deepEqual(back.files[0]!.next.cues.map((c) => [c.start, c.end, c.text]), [[1, 2, 'One'], [4, 5, '<00:00:04.000>Two <00:00:04.500>words']]);
  assert.match(back.files[0]!.next.styles.join('\n'), /color: #ffd400/);
});

test('a cross-track drag carries its region without moving the destination captions, and reports its new identity', () => {
  const source = withIds(readVtt('WEBVTT\n\nREGION\nid:main\nwidth:80%\nviewportanchor:10%,70%\n\nc1\n00:00:01.000 --> 00:00:02.000 region:main align:center\nOne\n\nc2\n00:00:03.000 --> 00:00:04.000 region:main\nTwo\n'));
  const destination = withIds(readVtt('WEBVTT\n\nREGION\nid:main\nwidth:90%\nviewportanchor:5%,95%\n\nc1\n00:00:05.000 --> 00:00:06.000 region:main\nThere\n'));
  const edit = cueEditOf(film, [{ op: 'props', edits: [
    { clip: id(A, 'c1'), prop: 'track', value: 1 },
    { clip: id(A, 'c2'), prop: 'track', value: 1 },
  ] }], (src) => src === A ? source : destination)!;
  const a = edit.files.find((f) => f.src === A)!.next;
  const b = edit.files.find((f) => f.src === B)!.next;
  assert.equal(a.cues.length, 0);
  assert.deepEqual(edit.ops, [], 'the empty track is kept in film.html');
  assert.equal(b.regions.length, 2, 'the two moved cues share the carried region');
  assert.equal(b.regions[0], destination.regions[0]);
  assert.match(b.regions[1]!, /id:main-2\nwidth:80%\nviewportanchor:10%,70%/);
  assert.deepEqual(b.cues.map((c) => [c.id, c.settings]), [['c2', 'region:main-2 align:center'], ['c3', 'region:main-2'], ['c1', 'region:main']]);
  assert.deepEqual(edit.moved, [{ from: id(A, 'c1'), src: B, id: 'c2' }, { from: id(A, 'c2'), src: B, id: 'c3' }]);
});

const decorated = (): Vtt => ({
  ...files.get(A)!,
  regions: ['id:main\nwidth:70%'],
  styles: [
    '::cue { --font: Songti; --loop: pulse; --out: fade; }',
    '::cue(.num) { font-size: 1.9em; animation: pop .2s; }',
    '::cue(#c1) { --color: purple; }',
    '::cue(#c2) { --in: pop; --size: 6.4cqmin; }',
    '@keyframes pop { from { scale: .9 } to { scale: 1 } }',
    '@keyframes pulse { to { scale: 1.2 } }',
    '@keyframes fade { to { opacity: 0 } }',
  ],
  cues: files.get(A)!.cues.map((c) => c.id === 'c1' ? c : { ...c, settings: 'region:main', text: '得<c.num>5</c>个点' }),
});
const conflicting = (): Vtt => ({
  ...files.get(B)!, regions: ['id:main\nwidth:30%'],
  styles: ['::cue { --font: Arial; } ::cue(.num) { color: green; } @keyframes pop { to { scale: 3 } }'],
});

test('a move preserves inherited styling, keyword effects and region without changing either neighbor', () => {
  const a = decorated(), b = conflicting();
  const move = cueEditOf(film, [{ op: 'props', edits: [{ clip: id(A, 'c2'), prop: 'track', value: 1 }] }], (src) => src === A ? a : b)!;
  const left = move.files.find((f) => f.src === A)!.next;
  const right = readVtt(writeVtt(move.files.find((f) => f.src === B)!.next));
  assert.deepEqual(left.cues, [a.cues[0]]);
  assert.deepEqual(cueRule(left, '::cue(#c1)'), { '--color': 'purple' });
  assert.deepEqual(right.cues[1], b.cues[0]);
  assert.equal(right.cues[0]!.settings, 'region:main-2');
  assert.deepEqual(right.regions, ['id:main\nwidth:30%', 'id:main-2\nwidth:70%']);
  assert.equal(inheritedCueRule(right, 'c1')['--font'], 'Arial');
  assert.equal(inheritedCueRule(right, 'c2')['--font'], 'Songti');
  assert.equal(cueSheet(right, 'c2'), cueSheet(a, 'c2'));
  const css = cueCss(right.styles.join('\n'), '.track');
  assert.match(css, /:where\(:not\(\[data-cue-id="c2"\]\)\)/);
  for (const name of ['pop', 'pulse', 'fade']) assert.ok(css.includes('@keyframes cf-track-c2-' + name));
  assert.match(css, /--in: cf-track-c2-pop/);
  assert.match(css, /animation: cf-track-c2-pop .2s/);
  assert.match(css, /@keyframes pop \{ to \{ scale: 3/);
  assert.doesNotMatch(removeCues(right, new Set(['c2'])).styles.join(''), /cutflow-cues|Songti/);
});

test('clipboard survives deletion or id reuse, repeated pastes share styling and can move back', () => {
  const a = decorated(), key = id(A, 'c2');
  const saved = new Map([[key, keepCue(a, a.cues[1]!)]]);
  const inserts: Op[] = [7, 9].map((at) => ({ op: 'insert', clip: cueStandIn(key, 1000) as never, at, track: 1 }));
  for (const original of [null, files.get(A)!]) {
    const paste = cueEditOf(film, inserts, (src) => src === A ? original : conflicting(), saved)!;
    const b = readVtt(writeVtt(paste.files.find((f) => f.src === B)!.next));
    assert.equal(b.cues[1]!.text, a.cues[1]!.text);
    assert.equal(b.cues[2]!.settings, 'region:main-2');
    assert.equal(b.styles.join('').match(/@keyframes pulse/g)?.length, 1);
    const again = cueEditOf(film, [{ op: 'props', edits: [{ clip: id(B, 'c2'), prop: 'track', value: 0 }] }], (src) => src === B ? b : original)!;
    const back = again.files.find((f) => f.src === A)!.next;
    assert.equal(cueSheet(back, back.cues.at(-1)!.id), cueSheet(a, 'c2'));
    assert.equal(cueSheet(again.files.find((f) => f.src === B)!.next, 'c3'), cueSheet(a, 'c2'));
  }
});
