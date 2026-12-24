import * as React from 'react';
import { createPortal } from 'react-dom';
import { nextTimelineName } from '../lib/timeline-name';
import { timelineConversationBusy } from '../lib/timeline-delete-guard';
import { pluginApi } from 'openfilm/studio/base';
import { appHost, openDocument } from 'openfilm/studio';

type Entry = { id: string; name: string; deleted?: boolean; conversation?: string };
type Index = { revision: number; timelines: Entry[]; active: string; owner: string };
const hiddenKey = (owner: string) => `openfilm.timeline-tabs.${owner}`;
function hiddenTabs(owner: string): string[] {
  try { const value = JSON.parse(sessionStorage.getItem(hiddenKey(owner)) || '[]'); return Array.isArray(value) ? value.filter((id) => typeof id === 'string').slice(0, 1000) : []; }
  catch { return []; }
}
const path = (project: string) => `projects/${encodeURIComponent(project)}/timelines`;

/** The editor opens only one document scope at a time. The shell unmounts its player
 * on navigation, so hidden timelines never keep decoding or playing audio. */
export function TimelineTabs({ projectId, beforeLeave }: {
  projectId: string;
  beforeLeave: () => Promise<void>;
}) {
  const [index, setIndex] = React.useState<Index | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [menu, setMenu] = React.useState(false);
  const [name, setName] = React.useState('');
  const [context, setContext] = React.useState<{ entry: Entry; x: number; y: number; rename?: boolean } | null>(null);
  const [draft, setDraft] = React.useState('');
  const contextRef = React.useRef<HTMLDivElement>(null);
  const [closed, setClosed] = React.useState<string[]>([]);
  const api = () => pluginApi('film');
  const reload = React.useCallback(async () => {
    const value = await pluginApi('film').get<Index>(path(projectId));
    setIndex(value); setClosed(hiddenTabs(value.owner));
    setName(value.timelines.find((x) => x.id === value.active)?.name ?? '');
    return value;
  }, [projectId]);
  React.useEffect(() => { let live = true; void api().get<Index>(path(projectId)).then((value) => {
    if (!live) return;
    setIndex(value); setClosed(hiddenTabs(value.owner)); setName(value.timelines.find((x) => x.id === value.active)?.name ?? '');
  }, (e: Error) => { if (live) setError(e.message); }); return () => { live = false; }; }, [projectId]);

  React.useEffect(() => {
    const refresh = (event: Event) => {
      const message = (event as CustomEvent<{ error?: string }>).detail?.error;
      if (message) setError(message);
      void reload().catch((e: Error) => setError(e.message));
    };
    window.addEventListener('openfilm:timelines-changed', refresh);
    return () => window.removeEventListener('openfilm:timelines-changed', refresh);
  }, [reload]);
  React.useEffect(() => {
    if (!context) return;
    contextRef.current?.querySelector<HTMLElement>(context.rename ? 'input' : 'button')?.focus();
    const close = (event: PointerEvent) => { if (!contextRef.current?.contains(event.target as Node)) setContext(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setContext(null); } };
    window.addEventListener('pointerdown', close); window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', escape, true); };
  }, [context]);
  const showContext = (entry: Entry, x: number, y: number) => {
    setMenu(false); setDraft(entry.name);
    setContext({ entry, x: Math.max(8, Math.min(x, window.innerWidth - 260)), y: Math.max(8, Math.min(y, window.innerHeight - 150)) });
  };
  const remove = async (entry: Entry) => {
    if (!index) return;
    const others = index.timelines.filter(x => !x.deleted && x.id !== entry.id);
    if (!others.length) throw new Error('至少保留一条时间线');
    if (timelineConversationBusy(entry, appHost?.conversations?.get())) throw new Error('该时间线所属对话仍有制作任务运行或等待，请先停止该对话的任务，再删除时间线');
    if (!window.confirm(`删除“${entry.name}”？将移入回收站，7 天后可自动清理。可在时间线管理或储存管理中恢复，原始素材与对话保留。`)) return;
    let target = projectId;
    if (entry.id === index.active) {
      await beforeLeave();
      const at = index.timelines.indexOf(entry);
      const adjacent = index.timelines.slice(at + 1).find(x => !x.deleted) ?? others.at(-1)!;
      const opened = await api().post<{ project: { id: string } }>(`${path(projectId)}/${adjacent.id}/open`);
      target = opened.project.id;
      // Navigate successfully first. A failed handoff never leaves the user in a deleted document.
      await openDocument(target);
    }
    await api().patch(`${path(target)}/${entry.id}`, { revision: index.revision, deleted: true });
    window.dispatchEvent(new Event('openfilm:timelines-changed'));
  };
  const hide = (ids: string[]) => {
    setClosed(ids);
    if (index) try { sessionStorage.setItem(hiddenKey(index.owner), JSON.stringify(ids)); } catch { /* optional UI preference */ }
  };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      if (!location.pathname.endsWith(projectId)) window.dispatchEvent(new CustomEvent('openfilm:timelines-changed', { detail: { error: message } }));
    }
    finally { setBusy(false); }
  };
  const open = async (id: string) => {
    await beforeLeave();
    const { project } = await api().post<{ project: { id: string } }>(`${path(projectId)}/${id}/open`);
    await openDocument(project.id);
  };
  const create = async (from?: string) => {
    if (!index) return;
    await beforeLeave();
    const value = await api().post<Index & { created: Entry }>(path(projectId), {
      revision: index.revision,
      name: from ? `${name} 副本`.slice(0, 80) : nextTimelineName(index.timelines),
      ...(from ? { from } : {}),
    });
    setIndex({ ...value, active: index.active });
    await open(value.created.id);
  };
  const patch = async (id: string, change: { name?: string; deleted?: boolean }) => {
    if (!index) return;
    await beforeLeave();
    await api().patch(`${path(projectId)}/${id}`, { revision: index.revision, ...change });
    await reload();
    if (change.name) window.dispatchEvent(new Event('openfilm:timeline-renamed'));
  };
  const button = 'shrink-0 rounded px-3 py-1.5 text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 focus-visible:outline focus-visible:outline-[var(--accent)]';
  const live = index?.timelines.filter((x) => !x.deleted) ?? [];
  return <div className="relative shrink-0 border-b border-[var(--border)] bg-[var(--bg-panel)]" data-timeline-tabs>
    <div className="flex min-w-0 items-center gap-1 px-2 py-1">
      <button type="button" className={button} disabled={busy || !index} aria-label="新增时间线" title="新增时间线" onClick={() => void run(() => create())}>＋</button>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist" aria-label="时间线">
        {live.filter((x) => !closed.includes(x.id) || x.id === index?.active).map((entry) => <button key={entry.id}
          type="button" role="tab" aria-selected={entry.id === index?.active} disabled={busy}
          className={`${button} ${entry.id === index?.active ? 'bg-[var(--bg-hover)] text-[var(--accent)]' : ''}`}
          onContextMenu={(event) => { event.preventDefault(); if (!busy) showContext(entry, event.clientX, event.clientY); }}
          onClick={() => { setContext(null); if (entry.id !== index?.active) void run(() => open(entry.id)); }}
          onKeyDown={(event) => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); showContext(entry, box.left, box.bottom); return; }
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role=tab]'));
            const at = tabs.indexOf(event.currentTarget);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            tabs[next]?.focus(); tabs[next]?.click();
          }}>{entry.name}</button>)}
      </div>
      <button type="button" className={button} disabled={busy || !index} aria-label="管理时间线" aria-expanded={menu} onClick={() => setMenu(!menu)}>•••</button>
    </div>
    {error && <p role="alert" className="px-3 py-1 text-xs text-red-400">{error} <button type="button" onClick={() => void run(async () => { await reload(); })}>重试</button></p>}
    {menu && index && <div className="absolute right-2 top-full z-50 w-72 rounded border border-[var(--border)] bg-[var(--bg-panel)] p-3 shadow-xl">
      <form onSubmit={(e) => { e.preventDefault(); void run(() => patch(index.active, { name })); }} className="flex gap-2">
        <input aria-label="时间线名称" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1 rounded bg-[var(--bg-hover)] px-2 text-sm" />
        <button type="submit" className={button} disabled={busy || !name.trim()}>重命名</button>
      </form>
      <button type="button" className={button} disabled={busy} onClick={() => void run(() => create(index.active))}>复制当前时间线</button>
      <div className="mt-2 max-h-64 overflow-y-auto">
        {live.map((entry) => <div key={entry.id} className="flex items-center justify-between gap-1 text-xs">
          <button type="button" className={`${button} min-w-0 truncate text-left`} disabled={busy} onClick={() => void run(async () => {
            hide(closed.filter((x) => x !== entry.id));
            await open(entry.id);
          })}>{entry.name}</button>

            <button type="button" className={button} disabled={busy || entry.id === index.active} title="关闭标签，保留时间线" onClick={() => hide([...closed, entry.id])}>隐藏</button>
            <button type="button" className={button} disabled={busy || live.length < 2} onClick={() => void run(() => remove(entry))}>删除</button>
        </div>)}
        {index.timelines.length > live.length && <details className="mt-2 border-t border-[var(--border)] pt-2 text-xs">
          <summary className="cursor-pointer">时间线回收站（{index.timelines.length - live.length}）</summary>
          {index.timelines.filter(entry => entry.deleted).map(entry =>
            <button key={entry.id} type="button" className={`${button} block w-full truncate text-left`} title={entry.id} disabled={busy} onClick={() => void run(async () => {
              await patch(entry.id, { deleted: false });
              hide(closed.filter(x => x !== entry.id));
              await open(entry.id);
            })}>恢复：{entry.name}</button>)}
        </details>}
      </div>
      <p className="mt-2 text-xs opacity-60">共享素材，各自保存剪辑、预览和撤销记录。右击标签可重命名或删除；至少保留一条时间线。</p>
    </div>}
    {context && createPortal(<div ref={contextRef} role={context.rename ? 'dialog' : 'menu'} aria-label={context.rename ? '重命名时间线' : '时间线操作'}
      className="fixed z-[200] w-60 rounded border border-[var(--border)] bg-[var(--bg-panel)] p-2 text-[var(--text)] shadow-xl"
      style={{ left: context.x, top: context.y }}>
      {context.rename ? <form onSubmit={event => { event.preventDefault(); void run(async () => { await patch(context.entry.id, { name: draft.trim() }); setContext(null); }); }}>
        <input aria-label="新时间线名称" maxLength={80} value={draft} onChange={event => setDraft(event.target.value)} className="w-full rounded bg-[var(--bg-hover)] p-2 text-sm" />
        <div className="mt-2 flex justify-end"><button type="button" className={button} onClick={() => setContext(null)}>取消</button><button type="submit" className={button} disabled={busy || !draft.trim()}>保存</button></div>
      </form> : <>
        <button role="menuitem" type="button" className={`${button} w-full text-left`} disabled={busy || live.length < 2} onClick={() => { setContext(null); void run(() => remove(context.entry)); }}>删除</button>
        <button role="menuitem" type="button" className={`${button} w-full text-left`} disabled={busy} onClick={() => setContext({ ...context, rename: true })}>重命名</button>
      </>}
    </div>, document.body)}
  </div>;
}
