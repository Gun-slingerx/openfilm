import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elapsed, filmResult, summarizeBatch } from '../chat/src/lib/batch-report.ts';

const rows = ['02', '03'].map((id) => ({ timeline: id, name: '时间线 ' + id, turnId: id, state: '已完成' }));
test('video duration uses timeline placement and speed, hidden tracks and separate audio are excluded', async () => {
  const tracks = [
    {
      clips: [
        { src: 'a.mp4', time: [10, 22], speed: 2 },
        { src: 'b.MOV', at: 6, time: [0, 2.005] },
        { src: 'a.mp4', sound: true },
        { src: 'pop.mp3' },
      ],
    },
    { hidden: true, clips: [{ src: 'c.mp4', time: [0, 120] }] },
    { captions: { src: 'captions/a.vtt' } },
  ];
  assert.equal(
    await filmResult(tracks, async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好\n\n00:03.000 --> 00:04.000\n世界'),
    '视频 8.01 秒 · 2 段视频 · 2 条字幕 · 2 段音频'
  );
  assert.match(
    await filmResult(tracks, async () => {
      throw Error();
    }),
    /1 条字幕轨/
  );
  assert.equal(await filmResult([{ clips: [{ src: 'a.mp4' }] }]), '1 段视频');
});
test('legacy 02 and 03 use their own saved reply and times, not the last reply for both', () => {
  const records = new Map(
    rows.map((r, i) => [
      r.turnId,
      {
        turn: {
          id: r.turnId,
          createdAt: new Date(0).toISOString(),
          updatedAt: new Date(i ? 636000 : 757000).toISOString(),
          status: 'ready',
        },
        items: [
          { kind: 'text', text: '**' + r.name + ' 完成**。其余未改动。' },
          { kind: 'thought', text: 'hidden' },
        ],
      },
    ])
  );
  const report = summarizeBatch(rows, records);
  assert.equal(report.done, 2);
  assert.equal(elapsed(report.total), '23 分 13 秒');
  assert.deepEqual(
    report.details.map((r) => r.result),
    ['时间线 02 完成', '时间线 03 完成']
  );
});
test('a stopped batch shows pending work and completed results, without counting waiting time', () => {
  const report = summarizeBatch(
    [{ ...rows[0], elapsedMs: 19000, result: '7 段视频' }, { ...rows[1], state: '待重试', elapsedMs: 4000 }, { state: '等待中' }],
    new Map([['03', { turn: { status: 'cancelled' } }]])
  );
  assert.equal(report.done, 1);
  assert.equal(report.total, 23000);
  assert.deepEqual(
    report.details.map((r) => r.state),
    ['已完成', '已停止', '等待中']
  );
  assert.equal(report.details[0].result, '7 段视频');
});
test('unknown times, interruptions and undone turns cannot masquerade as a completed batch', () => {
  const report = summarizeBatch([rows[0], { ...rows[1], state: '执行中' }], new Map([['02', { turn: { changesUndone: true } }]]));
  assert.equal(report.done, 0);
  assert.equal(report.total, undefined);
  assert.deepEqual(
    report.details.map((r) => r.state),
    ['已撤销', '待核对']
  );
});
