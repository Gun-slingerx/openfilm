import React from 'react';
import { createRoot } from 'react-dom/client';
import { CoverAiDesign } from '../../../plugins/cut/src/components/cover/CoverAiDesign';
import { CoverReferences, type CoverReference } from '../../../plugins/cut/src/components/cover/CoverReferences';
import '../shell/shell.css';
import { coverImageEdits } from '../../../plugins/cut/src/components/cover/CoverImage';
import { applyOps } from '../../../plugins/film/server/ops.mjs';
import { inverse } from '../../../plugins/cut/src/editor/undo';
import type { Film } from '@openfilm/film/page';
import { makeMedia } from 'openfilm/studio';
import { madePath } from '../../../plugins/cut/src/components/cover/CoverAi';
function Fixture() {
 const [used,setUsed]=React.useState<CoverReference[]>([]);
 const [base,setBase]=React.useState<string|null>("assets/frame.jpg");
 return <main style={{display:'flex',height:650}}><div style={{width:300,flexShrink:0,height:650,overflow:'auto'}}><CoverReferences projectId="fixture" onUse={setUsed} /></div><div style={{display:'flex',minWidth:0,width:400,flexShrink:0,height:650}}><CoverAiDesign projectId="fixture" references={used} onReferences={setUsed} looks={[]} stage={{w:1080,h:1920}} cover={{ratio:'9:16',name:'竖屏',where:'视频'}} picture={null} picturePath={base} nowLook={null} onApply={async()=>{}} onMakeImage={async ({prompt,refs,pick,signal}) => { const receipt=await makeMedia('/fixture','image',{prompt,ref:refs,ratio:'9:16',size:'2k'},pick,signal); return {path:madePath(receipt),url:'/fixture-result.png'}; }} onApplyImage={async image => { const before = { stage:{w:1080,h:1920}, tracks:[{clips:[{id:'look',src:'look-bold.html'}]},{clips:[{id:'frame',src:'frame-100.jpg',box:{x:0,y:-20,w:1080,h:2000}}]}] } as Film;
 const ops=coverImageEdits(before.tracks.flatMap(t=>t.clips),image.path);
 const after=applyOps(structuredClone(before) as never,ops as never) as Film;
 const undone=applyOps(structuredClone(after) as never,inverse(before,after,ops) as never);
 document.body.dataset.coverEdit=JSON.stringify({before,after,undone});
 document.body.dataset.appliedImage=image.path; }} /></div><button onClick={()=>setBase(null)}>测试空白封面</button><output hidden data-attached>{JSON.stringify(used)}</output></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
