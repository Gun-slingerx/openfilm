import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVtt, writeVtt, writeGroups, removeCues, readGroups, type Vtt, type Op } from '@openfilm/film/page';
import { cueEditOf, cueClipId, cueStandIn, keepCue } from './caption-blocks.ts';
import { replaceGroup, groupOf, groupStyle } from './caption-group-edit.ts';

const film = { tracks: ['a', 'b'].map((src) => ({ clips: [], captions: { src } })) };
const key = cueClipId('a', 'c1');
const move: Op = { op: 'props', edits: [{ clip: key, prop: 'track', value: 1 }] };
function source() {
  const a = readVtt('WEBVTT\n\nNOTE keep\n\nc1\n00:00:03.290 --> 00:00:05.820\n新款的2204-6W\n');
  writeGroups(
    a,
    [
      {
        id: 'c1',
        preset: 'model_number',
        x: 38,
        y: 70,
        align: 'center',
        motion: 'up',
        duration: 0.24,
        exit: 0.3,
        rowGap: 19,
        gap: 8,
        indent: 4,
        elements: [
          { role: 'label', text: '新款的', at: 3.29, size: 58 },
          { role: 'number', text: '2204', at: 4.33, color: '#fffefa', font: 'sans' },
          { role: 'suffix', text: '-6W', at: 4.89, dx: 17, dy: -6, motion: 'left', duration: 0.21 },
        ],
      },
    ],
    true
  );
  return a;
}
const roundTrip = (v: Vtt) => readVtt(writeVtt(v));
const group = (v: Vtt, id = 'c1') => groupOf(v, v.cues.find((c) => c.id === id)!)!;
function other() {
  const a = source();
  return replaceGroup(a, a.cues[0]!, { ...group(a), x: 81, align: 'right', gap: 3 });
}
test('cross-track move with identical IDs and overlapping captions preserves both groups and unrelated notes', () => {
  const a = source(),
    b = other();
  b.cues[0]!.start = 3;
  b.notes.push('NOTE cutflow-group-v1 {');
  const before = writeVtt(b);
  const result = cueEditOf(film, [move], (s) => (s === 'a' ? a : b))!;
  const left = roundTrip(result.files.find((f) => f.src === 'a')!.next);
  const right = roundTrip(result.files.find((f) => f.src === 'b')!.next);
  assert.deepEqual(left.notes, ['NOTE keep']);
  assert.deepEqual(right.cues[0], b.cues[0]);
  assert.deepEqual(group(right), group(b));
  assert.deepEqual(group(right, 'c2'), { ...group(a), id: 'c2' });
  assert.equal(writeVtt(b), before);
  assert.deepEqual(result.moved, [{ from: key, src: 'b', id: 'c2' }]);
  const back = cueEditOf(
    film,
    [{ op: 'props', edits: [{ clip: cueClipId('b', 'c2'), prop: 'track', value: 0 }] }],
    (s) => (s === 'a' ? left : right)
  )!;
  assert.deepEqual(group(back.files.find((f) => f.src === 'a')!.next), group(a));
  assert.deepEqual(back.files.find((f) => f.src === 'b')!.next.notes, b.notes);
});
test('same-track duplicate and cross-track copy rebind resolved metadata, preserving offsets', () => {
  const a = source(),
    b = readVtt('WEBVTT\n\nb\n00:00:08.000 --> 00:00:10.000\n普通\n');
  const result = cueEditOf(
    film,
    [0, 1].map((track) => ({ op: 'insert', from: key, at: 7, track })),
    (s) => (s === 'a' ? a : b)
  )!;
  for (const { src, next } of result.files) {
    const v = roundTrip(next);
    const id = src === 'a' ? 'c2' : 'c1';
    assert.deepEqual(group(v, id), { ...group(a), id });
    assert.equal(v.cues.find((c) => c.id === id)!.start, 7);
    if (src === 'b')
      assert.deepEqual(
        v.cues.find((c) => c.id === 'b'),
        b.cues[0]
      );
  }
});
test('paste after cut, deletion, ID reuse, repeated paste and independent editing', () => {
  const a = source(),
    saved = new Map([[key, keepCue(a, a.cues[0]!)]]);
  const deleted = removeCues(a, new Set(['c1']));
  assert.deepEqual(deleted.notes, ['NOTE keep']);
  const ops: Op[] = [7, 11].map((at) => ({ op: 'insert', clip: cueStandIn(key, 2530) as never, at, track: 1 }));
  for (const original of [deleted, other(), null]) {
    const result = cueEditOf(film, ops, (s) => (s === 'a' ? original : other()), saved)!;
    const v = roundTrip(result.files.find((f) => f.src === 'b')!.next);
    assert.equal(readGroups(v).size, 3);
    for (const id of ['c2', 'c3']) assert.deepEqual(group(v, id), { ...group(a), id });
    const updated = replaceGroup(v, v.cues[1]!, { ...group(v, 'c2'), gap: 25 });
    assert.equal(group(updated, 'c2').gap, 25);
    assert.equal(group(updated, 'c3').gap, 8);
    assert.equal(group(updated).gap, 3);
  }
});
test('a plain clipboard snapshot does not inherit a newly grouped source or stale destination note', () => {
  const a = source(),
    b = source();
  const plain = { ...a, notes: [] };
  b.cues = [];
  const saved = new Map([[key, keepCue(plain, plain.cues[0]!)]]);
  const result = cueEditOf(
    film,
    [{ op: 'insert', clip: cueStandIn(key, 2530) as never, at: 4, track: 1 }],
    (s) => (s === 'a' ? a : b),
    saved
  )!;
  assert.equal(readGroups(result.files.find((f) => f.src === 'b')!.next).size, 0);
});

test('same-start ordinary and group captions retain their order on an unrelated track', () => {
  const a = source(), b = other();
  b.cues.push({ ...b.cues[0]!, id: 'ordinary', text: '普通' });
  const result = cueEditOf(film, [{ op: 'insert', from: key, at: 8, track: 0 }], s => s === 'a' ? a : b)!;
  assert.deepEqual(result.files.map(f => f.src), ['a']);
});

test('comparison label survives transfer, never enters a saved style and can be removed independently', () => {
  const a = readVtt('WEBVTT\n\nc1\n00:00:04.000 --> 00:00:06.000\n双胎版的啊\n');
  writeGroups(a, [{
    id: 'c1', preset: 'title_subtitle', recall: { text: '单宽胎', index: 0 },
    elements: [{role:'title',text:'双胎版',at:4},{role:'subtitle',text:'的啊',at:4.5}],
  }], true);
  const b = other();
  const moved = cueEditOf(film, [move], (s) => s === 'a' ? a : b)!;
  const next = roundTrip(moved.files.find(f => f.src === 'b')!.next);
  const g = group(next, 'c2');
  assert.deepEqual(g.recall, {text:'单宽胎',index:0});
  assert.doesNotMatch(JSON.stringify(groupStyle(g)), /单宽胎|双胎版|recall/);
  const removed = replaceGroup(next, next.cues.find(c => c.id === 'c2')!, {...g, recall:undefined});
  assert.equal(group(roundTrip(removed), 'c2').recall, undefined);
  assert.deepEqual(group(removed), group(b));
  assert.deepEqual(removed.cues, next.cues);
});
