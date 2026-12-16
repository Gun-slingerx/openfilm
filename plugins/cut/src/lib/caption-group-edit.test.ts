import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVtt, writeVtt } from '@openfilm/film/page';
import { convert, groupOf, replaceGroup, splitParts, templates, timing } from './caption-group-edit.ts';

const text = '新款的2204-6W';
const original = readVtt(
  'WEBVTT\n\nNOTE unrelated\n\nSTYLE\n::cue(.hot){color:yellow}\n\nc1\n00:00:03.290 --> 00:00:05.820\n新款的<c.hot>2204-6W</c>\n\nc2\n00:00:06.000 --> 00:00:07.000\n<c.hot>不变</c>\n'
);
const make = () => convert(original, original.cues[0]!, 'model_number', splitParts(text, 'model_number'));
test('conversion preserves original rich caption, style, other cues and notes', () => {
  const v = make(),
    c = v.cues[0]!;
  assert.deepEqual(
    groupOf(v, c)?.elements.map((e) => e.text),
    ['新款的', '2204', '-6W']
  );
  assert.equal(writeVtt(replaceGroup(v, c, null)), writeVtt(original));
  assert.equal(original.notes.length, 1);
});
test('change only suffix style, timing, position and text', () => {
  const v = make(),
    c = v.cues[0]!,
    g = groupOf(v, c)!;
  const updated = replaceGroup(v, c, {
    ...g,
    elements: g.elements.map((e, i) =>
      i === 2 ? { ...e, dx: 12, dy: -5, text: '-7W', offset: 1.9, motion: 'pop' } : e
    ),
  });
  const saved = readVtt(writeVtt(updated)),
    next = groupOf(saved, saved.cues[0]!)!;
  assert.deepEqual(next.elements.slice(0, 2), g.elements.slice(0, 2));
  assert.equal(saved.cues[0]!.text, '新款的2204-7W');
  assert.equal(next.elements[2]!.dx, 12);
  assert.equal(next.elements[2]!.offset, 1.9);
  assert.deepEqual(saved.cues[1], original.cues[1]);
  assert.deepEqual(saved.styles, original.styles);
  assert.deepEqual(g.elements[2]!.text, '-6W');
});
test('dragging is bounded by previous/next entrances and end', () => {
  const v = make(),
    c = v.cues[0]!,
    g = groupOf(v, c)!;
  assert.equal(timing(g, c, 1, 5), g.elements[2]!.offset);
  assert.equal(timing(g, c, 2, -1), g.elements[1]!.offset);
  assert.equal(timing(g, c, 2, 10), 2.529);
});
test('each template can be applied with preserved text and same-count switches retain timing', () => {
  const v = make(),
    c = v.cues[0]!,
    g = groupOf(v, c)!;
  for (const preset of Object.keys(templates)) {
    const next = convert(v, c, preset, splitParts(text, preset), g);
    const updated = groupOf(next, next.cues[0]!)!;
    assert.equal(updated.preset, preset);
    if (updated.elements.length === 3)
      assert.deepEqual(
        updated.elements.map((e) => e.offset),
        g.elements.map((e) => e.offset)
      );
    assert.deepEqual(next.cues, original.cues);
  }
});
