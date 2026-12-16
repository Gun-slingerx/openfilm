import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deepseekModelChoice } from '../src/lib/deepseek-model.ts';

test('Flash 1214 keeps the exact Harness API choice and visibility', () => {
  const api = { value: '["deepseek-official", "deepseek-flash"]', name: 'DeepSeek-V4.1-Flash · DeepSeek API', hidden: true };
  assert.deepEqual(deepseekModelChoice(api), { ...api, name: 'DeepSeek V4.1-Flash-1214 · DeepSeek API' });
  assert.equal(api.name, 'DeepSeek-V4.1-Flash · DeepSeek API');
  const newer = { ...api, name: 'DeepSeek-V4.1-Flash-1225 · DeepSeek API' };
  assert.equal(deepseekModelChoice(newer), newer);
});

test('account, legacy, Pro and custom models keep their own identities', () => {
  for (const value of ['["deepseek-account","deepseek-flash"]', '["deepseek-official","deepseek-v4-flash"]',
    '["deepseek-official","deepseek-v4-pro"]', 'deepseek-flash', false]) {
    const choice = { value, name: 'original' };
    assert.equal(deepseekModelChoice(choice), choice);
  }
});

test('editing modes respect reasoning capabilities', async () => {
  const {editEffort} = await import('../src/lib/edit-mode.ts');
  const options = [{value:'low'},{value:'high'}];
  assert.equal(editEffort('fast',options),'low');
  assert.equal(editEffort('standard',options),undefined);
  assert.equal(editEffort('detailed',options),'high');
  assert.equal(editEffort('fast',[{value:'low',disabled:true}]),undefined);
});
