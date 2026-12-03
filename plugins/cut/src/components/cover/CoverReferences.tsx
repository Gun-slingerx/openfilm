import React from 'react';
import { createPortal } from 'react-dom';
export type CoverReference = { id: string; name: string; category: string; source: string; favorite: boolean; width: number; height: number; path?: string };
const base = '/api/plugins/film/cover-references';
export const referenceUrl = (id: string, full = false) => `${base}/${id}/image?kind=${full ? 'full' : 'thumb'}`;
export async function referenceRequest<T>(url: string, data?: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(url, data === undefined ? undefined : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const body = await res.json(); if (!res.ok) throw new Error(body.error || body.message || '操作失败'); return body;
}
const button = 'rounded-lg border border-[var(--border)] px-2 py-1.5 text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40';
export function CoverReferences({ projectId, onUse }: { projectId: string; onUse: (items: CoverReference[]) => void }) {
  const [items, setItems] = React.useState<CoverReference[]>([]);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [query, setQuery] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [favorite, setFavorite] = React.useState(false);
  const [preview, setPreview] = React.useState<string | null>(null);
  const [zoom, setZoom] = React.useState(false);
  const [limit, setLimit] = React.useState(40);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const fileInput = React.useRef<HTMLInputElement>(null);
  const load = () => referenceRequest<{ items: CoverReference[] }>(base).then(r => setItems(r.items));
  React.useEffect(() => { let live = true; referenceRequest<{ items: CoverReference[] }>(base).then(r => { if (live) setItems(r.items); }).catch(e => { if (live) setNotice(e.message); }); return () => { live = false; }; }, []);
  const filtered = items.filter(i => (!favorite || i.favorite) && (!category || (i.category || '未分类') === category) && `${i.name} ${i.source}`.toLowerCase().includes(query.toLowerCase()));
  const current = items.find(i => i.id === preview);
  const toggle = (id: string) => {
    if (!selected.includes(id) && selected.length >= 3) { setNotice('最多选择 3 张，第一张为主参考'); return; }
    setSelected(w => w.includes(id) ? w.filter(x => x !== id) : [...w,id]);
  };
  const patch = async (item: CoverReference, changes: object) => {
    try { const next = await referenceRequest<CoverReference>(`${base}/${item.id}`, changes, 'PATCH'); setItems(w => w.map(i => i.id === next.id ? next : i)); }
    catch (e) { setNotice(String(e)); }
  };
  const add = async (files: File[]) => {
    if (busy) return;
    setBusy(true); let count = 0; const errors: string[] = [];
    for (const file of files) {
      try {
        if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('仅支持 10 MB 内的 PNG、JPEG、WebP');
        const data = await new Promise<string>((resolve,reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]!); r.onerror = reject; r.readAsDataURL(file); });
        await referenceRequest(base, { name: file.name.replace(/\.[^.]+$/, ''), category: category === '未分类' ? '' : category, data }); count++;
      } catch (e) { errors.push(`${file.name}：${String(e)}`); }
    }
    try { await load(); } catch (e) { errors.push(String(e)); }
    setNotice(`已处理 ${count} 张，重复图片自动合并。${errors.join('；')}`); setBusy(false);
  };
  const use = async () => {
    setBusy(true);
    try { const r = await referenceRequest<{items: CoverReference[]}>(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/cover-references/attach`, { ids: selected }); onUse(r.items); setNotice('已附加到右侧。补充要求并发送后才会调用 AI。'); }
    catch (e) { setNotice(String(e)); } finally { setBusy(false); }
  };
  const close = () => { setPreview(null); setZoom(false); };
  React.useEffect(() => {
    if (!preview) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true);
  }, [preview]);
  return <section data-cover-references="" className="flex flex-col gap-3 text-[var(--text)]" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void add([...e.dataTransfer.files]); }}>
    <input aria-label="搜索参考封面" placeholder="搜索名称、来源…" value={query} onChange={e => { setQuery(e.target.value); setLimit(40); }} className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-field)] p-2 text-sm" />
    <div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={() => fileInput.current?.click()}>{busy ? '处理中…' : '导入图片'}</button><button className={button} aria-pressed={favorite} onClick={() => setFavorite(!favorite)}>{favorite ? '★ 只看收藏' : '☆ 收藏'}</button>
      <select aria-label="参考封面分类" className={button + ' bg-[var(--bg-field)]'} value={category} onChange={e => { setCategory(e.target.value); setLimit(40); }}><option value="">全部分类</option>{[...new Set(items.map(i => i.category || '未分类'))].map(c => <option key={c}>{c}</option>)}</select></div>
    <input ref={fileInput} hidden type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e => { void add([...e.target.files ?? []]); e.target.value = ''; }} />
    {notice && <p role="status" className="text-xs break-words">{notice}</p>}
    <p className="text-xs text-[var(--text-muted)]">{filtered.length} 张 · 点击图片预览，勾选后用于 AI 参考</p>
    {!items.length && <p className="py-8 text-center text-sm">导入或拖入参考封面图片<br />支持 PNG、JPEG、WebP</p>}
    <div className="grid grid-cols-2 gap-3">{filtered.slice(0,limit).map(item => <article key={item.id} className="overflow-hidden rounded-lg border border-[var(--border)]" data-reference-card={item.id}>
      <div className="relative"><button className="block w-full bg-[var(--bg-field)]" aria-label={`预览 ${item.name}`} onClick={() => { setPreview(item.id); setZoom(false); }}><img src={referenceUrl(item.id)} loading="lazy" decoding="async" alt={item.name} className="h-40 w-full object-contain" /></button><input type="checkbox" aria-label={`选择 ${item.name}`} checked={selected.includes(item.id)} onChange={() => toggle(item.id)} className="absolute right-2 top-2 h-4 w-4" /></div>
      <div className="p-2"><p className="truncate text-xs" title={item.name}>{item.name}</p><div className="mt-1 flex justify-between text-xs"><span>{selected.indexOf(item.id) === 0 ? '主参考' : item.category || '未分类'}</span><button aria-label={`收藏 ${item.name}`} aria-pressed={item.favorite} onClick={() => void patch(item, { favorite: !item.favorite })}>{item.favorite ? '★' : '☆'}</button></div></div>
    </article>)}</div>
    {filtered.length > limit && <button className={button} onClick={() => setLimit(limit+40)}>加载更多</button>}
    <footer className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--dialog-side)] py-3"><span className="text-xs">已选 {selected.length}/3</span><button className={button} onClick={() => setSelected([])}>清空</button><button className={button + ' bg-[var(--accent)] text-white'} disabled={!selected.length || busy} onClick={() => void use()}>用于 AI 参考</button></footer>
    {current && createPortal(<div role="dialog" aria-modal="true" aria-label="参考封面预览" className="fixed inset-0 z-[10200] flex items-center justify-center bg-black/70 p-8" onClick={e => { if (e.target === e.currentTarget) close(); }}><div className="flex max-h-full w-[min(900px,95vw)] flex-col gap-3 rounded-xl bg-[var(--bg-raised)] p-4 text-[var(--text)]">
      <div className="flex justify-between"><b>{current.name}</b><button className={button} onClick={close}>关闭预览</button></div>
      <div className="overflow-auto" style={{maxHeight:'65vh'}}><img src={referenceUrl(current.id,true)} alt={current.name} className={zoom ? 'max-w-none' : 'mx-auto max-h-[65vh] max-w-full object-contain'} onClick={() => setZoom(!zoom)} /></div>
      <div className="flex flex-wrap gap-2"><button className={button} onClick={() => setZoom(!zoom)}>{zoom ? '适应窗口' : '放大'}</button>{[-1,1].map(step => <button key={step} className={button} onClick={() => { const at=filtered.findIndex(i=>i.id===current.id); setPreview(filtered[(at+step+filtered.length)%filtered.length]?.id ?? current.id); setZoom(false); }}>{step<0?'上一张':'下一张'}</button>)}<button className={button} onClick={() => toggle(current.id)}>{selected.includes(current.id)?'取消选择':'选为参考'}</button></div>
      <label className="text-xs">分类 <input key={current.id} defaultValue={current.category} placeholder="未分类" className="rounded border border-[var(--border)] bg-[var(--bg-field)] p-2" onBlur={e => { if(e.target.value!==current.category) void patch(current,{category:e.target.value}); }} /></label>
      <p className="text-xs">{current.source} · {current.width} × {current.height} · 仅参考风格，不直接替换当前封面</p>
    </div></div>,document.body)}
  </section>;
}
