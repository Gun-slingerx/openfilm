// @ts-check
/** A bounded, data-only overlay plan. It never carries a background, URL, script, or image-edit operation.
 * @typedef {{kind:'text'|'rect',text:string,x:number,y:number,w:number,h:number,color:string,background:string,fontSize:number,weight:number,align:'left'|'center'|'right',radius:number,stroke:number,strokeColor:string}} PackagingLayer
 */
/** @param {unknown} value @returns {PackagingLayer[]} */
export function packagingLayers(value) {
  if (!Array.isArray(value) || !value.length || value.length > 12) return [];
  const color = (/** @type {unknown} */ v, /** @type {string} */ fallback) => typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v) ? v : fallback;
  const num = (/** @type {unknown} */ v, /** @type {number} */ low, /** @type {number} */ high, /** @type {number} */ fallback) => Math.max(low, Math.min(high, typeof v === 'number' && Number.isFinite(v) ? v : fallback));
  /** @type {PackagingLayer[]} */ const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || !['text','rect'].includes(item.kind)) return [];
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 120) : '';
    if (item.kind === 'text' && !text) return [];
    const x=num(item.x,0,0.95,0.08), y=num(item.y,0,0.95,0.1);
    out.push({kind:item.kind,text,x,y,w:num(item.w,0.03,1-x,0.8),h:num(item.h,0.02,1-y,0.15),color:color(item.color,'#ffffff'),background:color(item.background,'#ffcc00'),fontSize:num(item.fontSize,0.02,0.2,0.07),weight:num(item.weight,400,900,800),align:['left','center','right'].includes(item.align)?item.align:'left',radius:num(item.radius,0,0.1,0),stroke:num(item.stroke,0,0.008,0),strokeColor:color(item.strokeColor,'#000000')});
  }
  return out;
}
/** @param {PackagingLayer} layer @param {{w:number,h:number}} stage */
export function packagingPage(layer, stage) {
  const esc = (/** @type {string} */ s) => s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] ?? c));
  const w=Math.round(layer.w*stage.w),h=Math.round(layer.h*stage.h);
  const css=layer.kind==='text'?`color:var(--ink);font-family:Arial,"PingFang SC","Microsoft YaHei",sans-serif;font-size:${layer.fontSize*stage.w}px;font-weight:${layer.weight};line-height:1.12;text-align:${layer.align};white-space:pre-wrap;overflow-wrap:anywhere;-webkit-text-stroke:${layer.stroke*stage.w}px ${layer.strokeColor};paint-order:stroke fill`:`background:var(--ink);border-radius:${layer.radius*stage.w}px`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${w}, height=${h}"><style>:root{--ink:${layer.kind==='text'?layer.color:layer.background}}html,body{margin:0;width:100%;height:100%;background:transparent}.element{overflow:hidden;box-sizing:border-box;width:100%;height:100%;${css}}</style></head><body><div class="element">${layer.kind==='text'?esc(layer.text):''}</div></body></html>`;
}
