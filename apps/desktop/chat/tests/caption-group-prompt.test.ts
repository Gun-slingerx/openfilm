import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionGroupPrompt } from '../src/lib/caption-group-prompt.ts';

test('client caption instructions are scoped to the active skill', () => {
  assert.match(captionGroupPrompt([]), /profile "speech"/);
  assert.equal(captionGroupPrompt(['another-client']), '');
  assert.match(captionGroupPrompt(['zhugo-nongji-koubo']), /profile "zhugo-nongji-koubo".*浅黄后缀/);
});

test('the current pills select a style and preserve scope even after the skill page was sent', () => {
  assert.match(captionGroupPrompt(['local-zhugo-nongji-koubo', 'local-cutflow-style-warm']), /本条选用亲和讲解风/);
  const merged = captionGroupPrompt(['local-cutflow-asr']);
  assert.match(merged, /本次操作范围为 字幕识别、校对与语义分句。/);
  assert.equal(captionGroupPrompt(['local-cutflow-asr', 'local-cutflow-segments']), merged);
  assert.match(captionGroupPrompt(['local-cutflow-segments']), /本次操作范围为 字幕语义分句。/);
  assert.match(captionGroupPrompt(['local-cutflow-style-warm', 'local-cutflow-style-tech']), /先询问/);
});
