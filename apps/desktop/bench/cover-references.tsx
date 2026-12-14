import React from 'react';
import { createRoot } from 'react-dom/client';
import { CoverAiDesign } from '../../../plugins/cut/src/components/cover/CoverAiDesign';
import { CoverReferences, type CoverReference } from '../../../plugins/cut/src/components/cover/CoverReferences';
import '../shell/shell.css';
import { coverPackagingEdits, coverImageEdits } from '../../../plugins/cut/src/components/cover/CoverImage';
import { applyOps } from '../../../plugins/film/server/ops.mjs';
import { inverse } from '../../../plugins/cut/src/editor/undo';
import type { Film } from '@openfilm/film/page';
import { makeMedia } from 'openfilm/studio';
import { madePath } from '../../../plugins/cut/src/components/cover/CoverAi';
function Fixture() {
 const [used,setUsed]=React.useState<CoverReference[]>([]);
 const [base,setBase]=React.useState<string|null>("assets/frame.jpg");
 return <main style={{display:'flex',height:650}}><div style={{width:300,flexShrink:0,height:650,overflow:'auto'}}><CoverReferences projectId="fixture" onUse={setUsed} /></div><div style={{display:'flex',minWidth:0,width:400,flexShrink:0,height:650}}><CoverAiDesign projectId="fixture" references={used} onReferences={setUsed} looks={[]} stage={{w:1080,h:1920}} cover={{ratio:'9:16',name:'竖屏',where:'视频'}} picture={base ? {url: `/${base}`, page: false} : null} picturePath={base} nowLook={null} onApply={async d=>{
 const before={stage:{w:1080,h:1920},tracks:[{clips:[{id:'frame',src:'frame.jpg',time:[0,1],box:{x:10,y:-20,w:1100,h:2000},style:'filter:brightness(0.9)'}]}]} as Film;
 const layers=(d.layers??[]).map((l,i)=>({id:`cover-packaging-${i}`,src:`layer-${i}.html`,time:[0,1] as [number,number],box:{x:l.x*1080,y:l.y*1920,w:l.w*1080,h:l.h*1920}}));
 if(d.artwork)layers.push({id:'cover-packaging-artwork',src:d.artwork.path,time:[0,1],box:{x:d.artwork.box.x*1080,y:d.artwork.box.y*1920,w:d.artwork.box.w*1080,h:d.artwork.box.h*1920}});
 const ops=coverPackagingEdits(before.tracks.flatMap(t=>t.clips),layers);
 const after=applyOps(structuredClone(before) as never,ops as never) as Film;
 const undone=applyOps(structuredClone(after) as never,inverse(before,after,ops) as never);
 document.body.dataset.packaged=JSON.stringify({before,undone,layers:layers.length,baseUnchanged:JSON.stringify(before.tracks[0].clips[0])===JSON.stringify(after.tracks.flatMap(t=>t.clips).find(c=>c.id==='frame'))});
 }} onMakeImage={async ({prompt,refs,pick,signal,transparent,ratio}) => { const receipt=await makeMedia('/fixture','image',{prompt,ref:refs,ratio:ratio??'9:16',size:'2k',...(transparent?{transparent:true}:{})},pick,signal); return {path:madePath(receipt),url:'/fixture-result.png'}; }} onApplyImage={async image => { const before = { stage:{w:1080,h:1920}, tracks:[{clips:[{id:'look',src:'look-bold.html'}]},{clips:[{id:'frame',src:'frame-100.jpg',box:{x:0,y:-20,w:1080,h:2000}}]}] } as Film;
 const ops=coverImageEdits(before.tracks.flatMap(t=>t.clips),image.path);
 const after=applyOps(structuredClone(before) as never,ops as never) as Film;
 const undone=applyOps(structuredClone(after) as never,inverse(before,after,ops) as never);
 document.body.dataset.coverEdit=JSON.stringify({before,after,undone});
 document.body.dataset.appliedImage=image.path; setBase(image.path); }} /></div><button onClick={()=>setBase("covers/9x16/frame-10080-v1.jpg")}>测试切换选帧</button><button onClick={()=>setBase(null)}>测试空白封面</button><output hidden data-attached>{JSON.stringify(used)}</output></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
