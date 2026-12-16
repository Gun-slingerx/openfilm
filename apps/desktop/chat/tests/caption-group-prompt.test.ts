import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionGroupPrompt } from '../src/lib/caption-group-prompt.ts';

test('client caption instructions are scoped to the active skill', () => {
  assert.match(captionGroupPrompt([]), /profile "speech"/);
  assert.equal(captionGroupPrompt(['another-client']), '');
  assert.match(captionGroupPrompt(['zhugo-nongji-koubo']), /profile "zhugo-nongji-koubo".*浅黄后缀/);
});
