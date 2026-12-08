import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineConversationBusy } from '../src/lib/timeline-delete-guard.ts';

const zhao = { conversation: 'zhao' };
test('Zhu running does not block deletion in idle Zhao conversation', () => {
  assert.equal(timelineConversationBusy(zhao, { current: 'zhao', sessions: [{ id: 'zhu', state: 'running' }, { id: 'zhao' }] }), false);
});
test('another conversation waiting for input does not block deletion', () => {
  assert.equal(timelineConversationBusy(zhao, { current: 'zhao', sessions: [{ id: 'zhu', state: 'waiting' }, { id: 'zhao' }] }), false);
});
test('target ownership wins over navigation state during conversation handoff', () => {
  assert.equal(timelineConversationBusy(zhao, { current: 'zhu', sessions: [{ id: 'zhu', state: 'running' }, { id: 'zhao' }] }), false);
  assert.equal(timelineConversationBusy(zhao, { current: 'zhu', sessions: [{ id: 'zhao', state: 'running' }] }), true);
});
test('own running and waiting batches retain protection for sibling timelines', () => {
  for (const state of ['running', 'waiting']) assert.equal(timelineConversationBusy(zhao, { current: 'zhao', sessions: [{ id: 'zhao', state }] }), true);
});
test('legacy ownerless documents use only the current conversation', () => {
  assert.equal(timelineConversationBusy({}, { current: 'zhao', sessions: [{ id: 'zhu', state: 'running' }] }), false);
  assert.equal(timelineConversationBusy({}, { current: 'zhao', sessions: [{ id: 'zhao', state: 'running' }] }), true);
});
test('standalone browser without native conversation data retains deletion', () => {
  assert.equal(timelineConversationBusy(zhao, undefined), false);
});
