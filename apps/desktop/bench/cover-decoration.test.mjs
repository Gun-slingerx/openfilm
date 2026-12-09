import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lockedCoverPlan } from '../../../plugins/cut/src/components/cover/LockedCoverPlan.ts';
const good={facesReviewed:true,faces:[{x:.4,y:.4,w:.2,h:.2}],layers:[{kind:'text',text:'标题',x:.1,y:.05,w:.8,h:.1}],decoration:{x:.1,y:.8,w:.4,h:.1,prompt:'opaque gold panel'}};
test('bounded text and opaque artwork are allowed without replacing the base',()=>{const p=lockedCoverPlan(JSON.stringify(good));assert.equal(p.layers[0].text,'标题');assert.equal(p.decoration.prompt,'opaque gold panel');});
test('reject face overlaps, full-image decorations and incomplete inspection',()=>{
 for(const p of [{...good,facesReviewed:false},{...good,faces:null},{...good,decoration:{...good.decoration,y:.45}},{...good,decoration:{...good.decoration,x:0,y:0,w:1,h:1}},{...good,layers:[{...good.layers[0],y:.4}]}])assert.throws(()=>lockedCoverPlan(JSON.stringify(p)));
});
test('reject model-supplied image/script layers',()=>{assert.throws(()=>lockedCoverPlan(JSON.stringify({...good,layers:[{kind:'image',src:'http://bad'}]})));});
