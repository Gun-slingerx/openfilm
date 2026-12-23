import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectReview, reviewBatch } from './speech-review.mjs';
import { repeatedLines, selectCuts } from './speech-batch.mjs';

const lines = [
  [0, 2, '现在挪到这儿来了'],
  [2, 4, '气泵'],
  [4, 6, '就挪到这儿来了'],
];
function plan(id, guard = false) {
  const input = {
    sources: [{ id: 'src', duration: 6, src: 'assets/sample.mp4', speech: lines }],
    guards: guard ? [{ clip: 'src', start: 4, end: 6, id: 'g2' }] : [],
    pauses: [],
  };
  const reply = guard ? { keep: [[0, 0, 4]] } : {};
  return collectReview({
    id,
    name: '时间线' + id,
    input,
    reply,
    projectId: 'project',
    repeatedLines,
    compile: (choice) => {
      const { keep } = selectCuts(input, choice);
      return {
        recipe: { captions: lines, keep: keep.map(([, a, b]) => ['src', a, b]) },
        cueIds: ['0.0', '0.1', '0.2'],
      };
    },
  });
}
async function fixture(t, review, advise) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'collaboration-'));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  const opts = { cacheDir, turnId: 'test', review, advise, route: {} };
  const calls = [];
  const run = () =>
    reviewBatch(opts, async ({ planning, decisions }) => {
      if (planning) {
        for (const id of ['01', '02', '03']) planning.set(id, plan(id, id === '03'));
        return Array.from(planning, () => ({ planned: true }));
      }
      calls.push(decisions);
      return [...decisions.values()];
    });
  return { run, calls, opts };
}
const accept = (qs) => Object.fromEntries(qs.map((q) => [q.id, { label: q.options[0].label }]));
test('all three timelines wait together, no action before explicit answers, protected choices remain unavailable', async (t) => {
  const { run, calls } = await fixture(t, (qs) => {
    assert.equal(calls.length, 0);
    assert.equal(qs.length, 4);
    assert.deepEqual(
      qs[0].speechReview.preview.map((x) => x.start),
      [0, 4]
    );
    assert(!qs[3].options.some((o) => o.label === '删除第 2 句'));
    const answers = accept(qs);
    answers[qs[0].id] = { label: '删除第 2 句' };
    answers[qs[1].id] = { label: '暂缓这条时间线' };
    return answers;
  });
  const results = await run();
  assert.deepEqual(results[0].compiled.recipe.keep, [['src', 0, 4]]);
  assert(results[1].hold);
  assert.deepEqual(results[2].compiled.recipe.keep, [['src', 0, 6]]);
});
test('missing confirmation never applies and restoring a pending question reuses advice', async (t) => {
  let count = 0;
  const { run, calls, opts } = await fixture(
    t,
    () => null,
    () => {
      count++;
      return { tips: [{ id: 0, label: '删除第 1 句', reason: '两句表达相近' }] };
    }
  );
  await assert.rejects(run(), /尚未确认/);
  opts.review = () => ({});
  await assert.rejects(run(), /不完整/);
  assert.equal(calls.length, 0);
  opts.review = accept;
  await run();
  assert.equal(count, 1);
  assert.equal(calls.length, 1);
});
test('free text requires explicit reconfirmation after mapping', async (t) => {
  let rounds = 0;
  const { run, calls } = await fixture(
    t,
    (qs) => {
      assert.equal(calls.length, 0);
      const response = accept(qs);
      if (!rounds++) response[qs[0].id] = { text: '去掉后一句' };
      else assert.equal(qs[0].speechReview.selected, '删除第 2 句');
      return response;
    },
    (stage) => (stage === '理解修改意见' ? { choices: [2] } : { tips: [] })
  );
  await run();
  assert.equal(rounds, 2);
});

test('restoring a source cannot silently override a confirmed sentence cut', () => {
  const input = { sources: [{ id: 'src', duration: 6, src: 'assets/sample.mp4', speech: lines }], guards: [] };
  const p = collectReview({
    input,
    id: '01',
    name: '时间线 01',
    reply: {
      keep: [
        [0, 0, 2],
        [0, 4, 6],
      ],
    },
    repeatedLines: () => [[0, 1]],
    compile: ({ keep }) => ({
      recipe: { captions: [lines[0], lines[2]], keep: keep.map(([, a, b]) => ['src', a, b]) },
      cueIds: ['0.0', '0.2'],
    }),
  });
  const answers = { '01:0': { label: '删除第 1 句' }, '01:1': { label: '恢复该段原片全部话术' } };
  assert.throws(() => p.apply(answers), /冲突/);
  answers['01:1'].label = '暂缓这条时间线';
  assert.deepEqual(p.apply(answers), { hold: true });
});
