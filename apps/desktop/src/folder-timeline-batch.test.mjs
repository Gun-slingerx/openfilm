import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folderGroups, wantsFolderBatch, allocateFolderTimelines, matchFolderTimeline, runRemaining } from '../chat/src/lib/timeline-batch.ts';
const prompt='目前素材导入中三个文件夹 对应三个视频的素材，把这三个视频都剪辑一下 要求流程自然 三个视频分别放一个时间线';
const files=['a','b','c'].map(n=>({path:`../../assets/文件夹${n}/${n}.mp4`}));
const groups=folderGroups(prompt,files);
test('three folder request recognized; merge request stays single',()=>{
 assert.equal(wantsFolderBatch(prompt),true);
 assert.equal(wantsFolderBatch('三个文件夹剪辑后合并到一个时间线'),false);
 assert.equal(groups.length,3);
 assert.throws(()=>folderGroups(prompt,files.slice(0,2)),/指令要求 3/);
 assert.deepEqual(folderGroups('分别剪辑“文件夹a”和“文件夹c”到时间线',files).map(g=>g.folder),[groups[0].folder,groups[2].folder]);
});
test('preserves existing edit, uses empty target, creates only missing target',async()=>{
 const created=[];
 const plan=await allocateFolderTimelines(groups,[{item:{id:'finished',name:'时间线02'},clips:[{src:'assets/b.mp4'}]},{item:{id:'empty',name:'时间线01'},clips:[]}],async g=>{created.push(g);return {id:'new',name:g.folder};});
 assert.deepEqual(plan.map(r=>r.target.id),['empty','finished','new']);
 assert.deepEqual(created,[groups[2]]);
});
test('preflight ambiguity never creates partial targets',async()=>{
 let count=0;
 await assert.rejects(allocateFolderTimelines(groups,[{item:{id:'x',name:'x'},clips:[{src:'b.mp4'}]},{item:{id:'y',name:'y'},clips:[{src:'b.mp4'}]}],async()=>{count++;return {id:'new',name:'new'};}),/多条/);
 assert.equal(count,0);
});
test('retry reuses empty targets; nonempty unrelated timelines untouched',async()=>{
 const snapshots=groups.map((g,i)=>({item:{id:String(i),name:g.folder.split('/').at(-1)},clips:[]}));
 snapshots.unshift({item:{id:'other',name:'other'},clips:[{src:'other.mp4'}]});
 const plan=await allocateFolderTimelines(groups,snapshots,async()=>{throw Error('should reuse')});
 assert.deepEqual(plan.map(r=>r.target.id),['0','1','2']);
 assert.equal(matchFolderTimeline(groups,['a.mp4','b.mp4']),null);
 assert.equal(matchFolderTimeline([{folder:'a',files:['a/x.mp4']},{folder:'b',files:['b/x.mp4']}],['x.mp4']),null);
});
test('sequential failure stops queue and resume skips completed rows',async()=>{
 const rows=[{state:'等待中',id:0},{state:'等待中',id:1},{state:'等待中',id:2}];
 const calls=[];
 await runRemaining(rows,async row=>{calls.push(row.id);return row.id!==1},()=>{});
 assert.deepEqual(calls,[0,1]);assert.deepEqual(rows.map(r=>r.state),['已完成','待重试','等待中']);
 await runRemaining(rows,async row=>{calls.push(row.id);return true},()=>{});
 assert.deepEqual(calls,[0,1,1,2]);
});
