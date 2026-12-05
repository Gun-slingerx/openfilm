import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchConversationDocument } from './conversation-document.ts';
test('unsaved edits finish saving before the document changes', async () => {
  const calls: string[]=[];
  await switchConversationDocument({current:'A',isCurrent:()=>true,resolve:async()=> 'B',save:async()=>{calls.push('save edits');await Promise.resolve();calls.push('saved');},open:async id=>{calls.push(id);}});
  assert.deepEqual(calls,['save edits','saved','B']);
});
test('save failure preserves the old document and never activates the target', async () => {
  let opened=false;
  await assert.rejects(switchConversationDocument({current:'A',isCurrent:()=>true,resolve:async()=> 'B',save:async()=>{throw Error('disk full');},open:async()=>{opened=true;}}), /disk full/);
  assert.equal(opened,false);
});
test('superseded during save finishes saving but skips target activation', async () => {
  let current=true; let saved=false; let opened=false;
  await switchConversationDocument({current:'A',isCurrent:()=>current,resolve:async()=> 'B',save:async()=>{current=false;await Promise.resolve();saved=true;},open:async()=>{opened=true;}});
  assert.equal(saved,true);assert.equal(opened,false);
});
test('superseded during resolve does not save or activate an obsolete target', async () => {
  let current=true;
  await switchConversationDocument({current:'A',isCurrent:()=>current,resolve:async()=>{current=false;return 'B';},save:async()=>assert.fail(),open:async()=>assert.fail()});
});
test('switching back to the document still shown requires no reload', async () => {
  await switchConversationDocument({current:'A',isCurrent:()=>true,resolve:async()=> 'A',save:async()=>assert.fail(),open:async()=>assert.fail()});
});
