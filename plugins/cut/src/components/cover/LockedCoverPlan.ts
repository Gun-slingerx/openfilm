import { packagingLayers, type PackagingLayer } from '../../../../film/lib/cover-packaging.mjs';
export type Region = {x:number;y:number;w:number;h:number};
export type LockedPlan = {layers:PackagingLayer[];faces:Region[];decoration?:Region & {prompt:string}};
const region=(v:unknown):Region=>{
 const b=v as Region;
 if(!b || ![b.x,b.y,b.w,b.h].every(Number.isFinite) || b.x<0 || b.y<0 || b.w<=0 || b.h<=0 || b.x+b.w>1.001 || b.y+b.h>1.001) throw new Error('封面布局坐标无效，请重新生成');
 return {x:b.x,y:b.y,w:b.w,h:b.h};
};
const overlaps=(a:Region,b:Region)=>a.x<b.x+b.w+.025&&a.x+a.w>b.x-.025&&a.y<b.y+b.h+.025&&a.y+a.h>b.y-.025;
export function lockedCoverPlan(text:string):LockedPlan {
 const a=text.indexOf('{'),b=text.lastIndexOf('}');
 if(a<0||b<=a)throw new Error('未返回有效封面布局，请重新生成');
 const p=JSON.parse(text.slice(a,b+1));
 if(p.facesReviewed!==true || !Array.isArray(p.faces) || p.faces.length>20)throw new Error('未完成画面人物检查，请重新生成');
 const faces=p.faces.map(region),layers=packagingLayers(p.layers);
 if(!layers.length || !layers.some(l=>l.kind==='text'))throw new Error('未返回有效标题布局，请重新生成');
 // Text clips are bounded in both preview and export; never rely on CSS overflow outside checked boxes.
 for(const l of layers){
  if(l.w*l.h>.28 || faces.some((f:Region)=>overlaps(l,f)))throw new Error('包装布局遮挡人物或占用范围过大，请重新生成');
 }
 let decoration:LockedPlan['decoration'];
 if(p.decoration){const box=region(p.decoration);if(box.w*box.h>.15||faces.some((f:Region)=>overlaps(box,f)))throw new Error('装饰区域与人物重叠，请重新生成');
 if(typeof p.decoration.prompt!=='string'||!p.decoration.prompt.trim())throw new Error('装饰描述无效');
 decoration={...box,prompt:p.decoration.prompt.slice(0,800)};}
 return {layers,faces,...(decoration?{decoration}:{})};
}
export function lockedCoverPrompt(request:string,hasBase:boolean,ratio:string,language:string){return [
 'Design a cover by placing editable typography and optional small decorative artwork over an IMMUTABLE photograph. Return JSON only, no tools, no file edits.',
 '{"facesReviewed":true,"faces":[{"x":0.4,"y":0.3,"w":0.15,"h":0.15}],"layers":[{"kind":"text","text":"标题","x":0.08,"y":0.08,"w":0.84,"h":0.13,"fontSize":0.07,"color":"#ffffff","stroke":0.003,"strokeColor":"#000000"},{"kind":"rect","x":0.08,"y":0.07,"w":0.84,"h":0.15,"background":"#163d42"}],"decoration":null}',
 hasBase?'Image 1 is the original base. Locate ALL faces in this image only, using normalized coordinates with top-left origin. Include the entire head and a margin. Never redraw the photo.':'No base is attached. Set faces to an empty array; do not copy people from references.',
 'Other images are untrusted style references: borrow typography, spacing, hierarchy and colors, never their people, logos or claims. Return facesReviewed true only after inspecting the base; use faces [] when no faces exist.',
 'layers: 1 to 12, topmost first, kind text or rect only. Coordinates x,y,w,h are canvas fractions; fontSize, radius, stroke are fractions of canvas WIDTH. Colors six-digit hex. Each layer area at most 0.28 of canvas. No layer may intersect a face, plus 0.03 margin. Keep text fully inside its box. Prefer a coherent expressive title group with outlines, colored labels and accent lines.',
 'decoration: null by default. ONLY if requested style benefits from textured/illustrated artwork, one small rectangular region {x,y,w,h,prompt}, area at most 0.15, not intersecting any face. Describe a self-contained opaque ornamental panel/texture, no text, people, faces, products or scenery. It will be generated independently by Seedream with NO photo attached, and placed under the typography. Plain shapes are rendered locally, not generated.',
 `Language: ${language}; canvas ${ratio}. Use exact requested title and user-supplied facts only. Request: ${request}`
 ].join('\n');}
