import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HISTORY_PAGE_SIZE, historyStart, earlierHistoryStart } from '../src/lib/history-window.ts';
test('large histories initially mount only the latest page and expansion reaches every turn', () => {
  const ids = Array.from({length:1000}, (_,i)=>String(i));
  let start = historyStart(ids, null);
  assert.equal(ids.slice(start).length, HISTORY_PAGE_SIZE);
  while(start) { const next = earlierHistoryStart(start); assert.ok(start-next<=HISTORY_PAGE_SIZE); start=next; }
  assert.equal(ids.slice(start).length,1000);
});
test('incoming replies preserve the current first message and include the live tail', () => {
  const ids = Array.from({length:30},(_,i)=>String(i));
  const first = ids[historyStart(ids,null)];
  assert.equal(historyStart([...ids,'30'],first),30-HISTORY_PAGE_SIZE);
  assert.equal([...ids,'30'].slice(historyStart(ids,first)).at(-1),'30');
});
test('unknown/deleted anchors and a different conversation cannot leak old rows', () => {
  assert.equal(historyStart(['B1','B2'],'A1'),0);
  assert.equal(historyStart([],null),0);
  assert.equal(earlierHistoryStart(1),0);
});
