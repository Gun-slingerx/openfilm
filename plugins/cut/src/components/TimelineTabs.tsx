import * as React from 'react';
import { pluginApi } from 'openfilm/studio/base';
import { openDocument } from 'openfilm/studio';

type Entry = { id: string; name: string; deleted?: boolean };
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

  const hide = (ids: string[]) => {
    setClosed(ids);
    if (index) try { sessionStorage.setItem(hiddenKey(index.owner), JSON.stringify(ids)); } catch { /* optional UI preference */ }
  };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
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
      name: from ? `${name} 副本`.slice(0, 80) : `时间线 ${String(index.timelines.length + 1).padStart(2, '0')}`,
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
          onClick={() => { if (entry.id !== index?.active) void run(() => open(entry.id)); }}
          onKeyDown={(event) => {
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
        {index.timelines.map((entry) => <div key={entry.id} className="flex items-center justify-between gap-1 text-xs">
          <button type="button" className={`${button} min-w-0 truncate text-left`} disabled={busy} onClick={() => void run(async () => {
            if (entry.deleted) await patch(entry.id, { deleted: false });
            hide(closed.filter((x) => x !== entry.id));
            await open(entry.id);
          })}>{entry.deleted ? '恢复：' : ''}{entry.name}</button>
          {!entry.deleted && entry.id !== index.active && <>
            <button type="button" className={button} disabled={busy} title="关闭标签，保留时间线" onClick={() => hide([...closed, entry.id])}>隐藏</button>
            <button type="button" className={button} disabled={busy} onClick={() => {
              if (window.confirm(`删除“${entry.name}”？可以在此恢复；共享素材会保留。`)) void run(() => patch(entry.id, { deleted: true }));
            }}>删除</button>
          </>}
        </div>)}
      </div>
      <p className="mt-2 text-xs opacity-60">共享素材，各自保存剪辑、预览和撤销记录。切换到其他时间线后可删除当前时间线。</p>
    </div>}
  </div>;
}
