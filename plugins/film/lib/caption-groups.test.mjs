import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVtt, writeVtt } from './webvtt.mjs';
import { readGroups, writeGroups } from './caption-groups.mjs';

function track() {
  return readVtt(
    'WEBVTT\n\nNOTE other\n\nmodel\n00:00:03.290 --> 00:00:05.820\n新款的2204-6W\n\nother\n00:00:06.000 --> 00:00:07.000\n<c.hot>other</c>\n'
  );
}
const group = {
  cueIndex: 0,
  preset: 'model_number',
  elements: [
    { role: 'label', text: '新款的', at: 3.29 },
    { role: 'number', text: '2204', at: 4.33 },
    { role: 'suffix', text: '-6W', at: 4.89 },
  ],
};
test('model stays one searchable cue with relative times after save and move', () => {
  const v = track();
  writeGroups(v, [group], true);
  const saved = readVtt(writeVtt(v));
  saved.cues[0].start += 1;
  saved.cues[0].end += 1;
  const g = readGroups(saved).get(saved.cues[0]);
  assert.deepEqual(
    g.elements.map((e) => [e.row, e.offset, e.size]),
    [
      [0, 0, 60],
      [1, 1.04, 130],
      [1, 1.6, 104],
    ]
  );
  assert.deepEqual(saved.cues[1], v.cues[1]);
  assert.equal(saved.cues.length, 2);
  saved.cues.reverse();
  assert.equal(readGroups(saved).get(saved.cues[1]).gap, 6);
  saved.cues[1].text = 'edited';
  assert.equal(readGroups(saved).size, 0);
  saved.notes.push('NOTE cutflow-group-v1 {');
  assert.equal(readGroups(saved).size, 0);
});
for (const [preset, roles] of Object.entries({
  number_emphasis: 'number unit',
  comparison: 'left right',
  stack: 'line line line line',
  title_subtitle: 'title subtitle',
  staircase: 'step step step',
  tag: 'tag text',
  qa: 'question answer',
})) {
  test('round trip ' + preset, () => {
    const v = track();
    const elements = roles.split(' ').map((role, i) => ({ role, text: role, at: 3.29 + i * 0.1 }));
    v.cues[0].text = elements.map((e) => e.text).join('');
    writeGroups(v, [{ id: 'model', preset, elements }], true);
    assert.equal(readGroups(readVtt(writeVtt(v))).size, 1);
    writeGroups(v, [{ id: 'model', remove: true }], false);
    assert.deepEqual(v.notes, ['NOTE other']);
  });
}
test('reject duplicate targets, invalid times, text mismatches and arbitrary styles', () => {
  for (const fields of [
    { at: 2 },
    { at: 5.82 },
    { at: 4 },
    { text: 'unexpected' },
    { color: 'url(x)' },
    { motion: 'html' },
    { size: 999 },
    { role: 'number' },
    { css: 'x' },
  ]) {
    const spec = structuredClone(group);
    Object.assign(spec.elements[2], fields);
    assert.throws(() => writeGroups(track(), [spec], true));
  }
  assert.throws(() => writeGroups(track(), [group, group], true));
  assert.throws(() => writeGroups(track(), [{ ...group, preset: '__proto__' }], true));
});

test('film seek lays out staged parts once and never renders the fallback twice', async (t) => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { open } = await import('./shared.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'of-group-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const v = track();
  writeGroups(v, [{ ...group, recall: { text: '2104', index: 1, sync: true } }], true);
  await writeFile(join(dir, 'zh.vtt'), writeVtt(v));
  await writeFile(
    join(dir, 'bg.html'),
    '<body><script>window.film={duration:7,width:540,height:960,frame(){}}</script>'
  );
  await writeFile(
    join(dir, 'film.html'),
    `<!doctype html><html><head><meta name="viewport" content="width=540, height=960"></head><body>
<section><track kind="captions" src="zh.vtt"></section>
<section><iframe id="bg" src="bg.html"></iframe></section></body></html>`
  );
  const s = await open(dir);
  try {
    const at = async (time) => {
      await s.film.seek(time);
      return s.film.page.evaluate(() =>
        [...document.querySelectorAll('.cue-text')].map((el) =>
          [...el.querySelectorAll('[data-role]')]
            .filter((e) => +e.style.opacity)
            .map((e) => {
              const { x, y, width, height } = e.getBoundingClientRect();
              return { x, y, width, height };
            })
        )
      );
    };
    const full = await at(5.3);
    assert.equal(full.length, 1);
    const [label, number, suffix] = full[0];
    assert.equal(number.y - label.y - label.height, 8);
    assert.equal(suffix.x - number.x - number.width, 3);
    const priorVisible = () => s.film.page.evaluate(() => +document.querySelector('[data-recall]').style.opacity > 0);
    assert.equal(await priorVisible(), true);
    assert.deepEqual(await at(3.6), [[label]]);
    assert.equal(await priorVisible(), false);
    assert.deepEqual(await at(4.65), [[label, number]]);
    assert.equal(await priorVisible(), true);
    assert.deepEqual(await at(5.83), []);
    assert.deepEqual(await at(6.3), [[]]);
    assert.deepEqual(await at(5.3), full);
  } finally {
    await s.close();
  }
});

test('WebVTT 02.280 accepts an element at 2.28 and diagnoses exclusive end', () => {
  const vtt = readVtt('WEBVTT\n\nc2\n00:00:02.280 --> 00:00:03.280\n这个加高软管\n');
  const spec = { id: 'c2', preset: 'tag', elements: [
    { role: 'tag', text: '这个', at: 2.28 },
    { role: 'text', text: '加高软管', at: 2.48 },
  ] };
  writeGroups(vtt, [spec], true);
  assert.equal(readGroups(vtt).get(vtt.cues[0]).elements[0].offset, 0);
  spec.elements[1].at = 3.28;
  assert.throws(() => writeGroups(vtt, [spec], true), /c2.*elements\[1\].at.*endExclusive/);
});
