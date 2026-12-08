import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTimelineName } from '../src/lib/timeline-name.ts';
test('new timelines reuse the smallest free live number without counting deleted entries', () => {
  assert.equal(nextTimelineName([{name:'时间线 01',deleted:true},{name:'时间线 02'}]), '时间线 01');
  assert.equal(nextTimelineName([{name:'时间线 01'},{name:'时间线 03'}]), '时间线 02');
  assert.equal(nextTimelineName([{name:'时间线 01'},{name:'时间线 02'}]), '时间线 03');
  assert.equal(nextTimelineName([{name:'产品介绍'},{name:'时间线 01 副本'}]), '时间线 01');
  assert.equal(nextTimelineName([{name:'时间轴01'},{name:'时间线 2'}]), '时间线 03');
  assert.equal(nextTimelineName([]), '时间线 01');
});
