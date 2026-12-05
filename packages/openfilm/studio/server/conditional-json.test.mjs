import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conditionalJson } from './conditional-json.mjs';
function answer(body, tag) {
  let result;
  conditionalJson({ headers: { 'if-none-match': tag } }, { writeHead(status, headers) { result = {status, headers}; }, end(text) { result.text=text; } }, body);
  return result;
}
test('only an identical fresh representation returns 304, including project identity and file changes', () => {
  const body = { project: { id: 'A' }, doc: { clips: ['one'] }, files: ['one'] };
  const first = answer(body);
  assert.equal(first.status, 200);
  assert.equal(answer(body, first.headers.etag).status, 304);
  assert.equal(answer({...body, project: {id:'B'}}, first.headers.etag).status, 200);
  assert.equal(answer({...body, doc: {clips:['two']}}, first.headers.etag).status, 200);
  assert.equal(answer({...body, files:[]}, first.headers.etag).status, 200);
  assert.equal(first.headers['cache-control'], 'no-store');
});
