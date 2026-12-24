import * as React from 'react';
import { SettingsButton } from './ui';

type Row = {
  key: string;
  project: string;
  projectId: string;
  type: 'chat' | 'timeline';
  ids: string[];
  name: string;
  bytes: number;
  at: number;
  expires: number;
  reason: string;
  pending: boolean;
};
type RecordItem = { at: number; action: string; count: number; bytes: number; kept: number; skipped: number };
type Snapshot = { rows: Row[]; auto: boolean; notify: boolean; history: RecordItem[]; errors: string[]; count: number };
type Request = {
  action: 'list' | 'settings' | 'restore' | 'purge' | 'check';
  keys?: string[];
  auto?: boolean;
  notify?: boolean;
};
const size = (n: number) =>
  n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB';
function remaining(ms: number) {
  if (ms <= 0) return '已到期';
  const hours = Math.floor(ms / 3600000);
  return hours >= 24
    ? Math.floor(hours / 24) + ' 天 ' + (hours % 24) + ' 小时'
    : hours + ' 小时 ' + (Math.floor(ms / 60000) % 60) + ' 分';
}

export function RecycleBin({ refresh }: { refresh: () => void }) {
  const bridge = (window as unknown as { openfilmNative?: { recycle?: (r: Request) => Promise<Snapshot> } })
    .openfilmNative?.recycle;
  const [state, setState] = React.useState<Snapshot>();
  const [error, setError] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [now, setNow] = React.useState(Date.now);
  const [query, search] = React.useState('');
  const [type, filter] = React.useState('');
  const [project, choose] = React.useState('');
  const [sort, order] = React.useState('expires');
  const [selection, select] = React.useState<string[]>([]);
  const [message, say] = React.useState('');
  const request = async (q: Request) => {
    if (!bridge || running) return;
    setRunning(true);
    setError('');
    say('');
    try {
      const snapshot = await bridge(q);
      setState(snapshot);
      select([]);
      setNow(Date.now());
      if (q.action === 'restore' || q.action === 'purge' || q.action === 'check') {
        if (snapshot.count > 0) say((q.action === 'restore' ? '已恢复 ' : '已清理 ') + snapshot.count + ' 项');
        else if (q.action === 'check') say('本次未清理任何项目');
        window.dispatchEvent(new CustomEvent('openfilm:timelines-changed'));
        refresh();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  };
  React.useEffect(() => {
    void request({ action: 'list' });
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  if (!bridge) return null;
  const all = state?.rows ?? [];
  const rows = all
    .filter(
      (r) =>
        (!project || project === r.projectId) &&
        (!type || type === r.type) &&
        r.name.toLowerCase().includes(query.trim().toLowerCase())
    )
    .sort((a, b) => (sort === 'size' ? b.bytes - a.bytes : sort === 'new' ? b.at - a.at : a.expires - b.expires));
  const picked = rows.filter((r) => selection.includes(r.key));
  const line = 'flex flex-wrap gap-2 items-center';
  const field = 'min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-[var(--text)]';
  const apply = (action: 'restore' | 'purge', items: Row[]) => void request({ action, keys: items.map((r) => r.key) });
  return (
    <section
      aria-label="回收站"
      className="my-3 rounded-xl border border-[var(--border)] p-4 text-[13px] text-[var(--text-muted)]"
    >
      <div className={line + ' justify-between'}>
        <strong className="text-[15px] text-[var(--text)]">回收站 · {all.length} 项</strong>
        <span>关联数据 {size(all.reduce((n, r) => n + r.bytes, 0))}</span>
        <SettingsButton disabled={running} onClick={() => void request({ action: 'list' })}>
          刷新
        </SettingsButton>
      </div>
      <p className="my-2">保留 7 天。原始素材、共享文件及订单工程受保护，实际释放量可能较少。归档对话不会过期。</p>
      {state && (
        <div className={line}>
          <label>
            <input
              type="checkbox"
              disabled={running}
              checked={state.auto}
              onChange={(e) => void request({ action: 'settings', auto: e.target.checked })}
            />{' '}
            空闲时自动清理
          </label>
          <label>
            <input
              type="checkbox"
              disabled={running}
              checked={state.notify}
              onChange={(e) => void request({ action: 'settings', notify: e.target.checked })}
            />{' '}
            完成后通知
          </label>
          <SettingsButton disabled={running} onClick={() => void request({ action: 'check' })}>
            清理到期项
          </SettingsButton>
        </div>
      )}
      <div role="status" className="my-2">
        {running ? '正在核查…' : message}
      </div>
      <div role="alert" className="max-h-24 overflow-auto text-amber-600">
        {error}
        {state?.errors.map((s) => (
          <p key={s}>{s}</p>
        ))}
      </div>
      {all.length > 0 ? (
        <>
          <div className={line + ' my-3'}>
            <input
              className={field + ' flex-1'}
              placeholder="搜索对话或时间线"
              aria-label="搜索名称"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select className={field} aria-label="项目" value={project} onChange={(e) => choose(e.target.value)}>
              <option value="">全部项目</option>
              {[...new Map(all.map((r) => [r.projectId, r.project]))].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select className={field} aria-label="类型" value={type} onChange={(e) => filter(e.target.value)}>
              <option value="">全部类型</option>
              <option value="chat">对话</option>
              <option value="timeline">时间线</option>
            </select>
            <select className={field} aria-label="排序" value={sort} onChange={(e) => order(e.target.value)}>
              <option value="expires">即将到期</option>
              <option value="new">最近删除</option>
              <option value="size">占用最大</option>
            </select>
          </div>
          <div className="max-h-80 overflow-y-auto">
            {rows.map((r) => {
              const ms = r.expires - now;
              return (
                <div key={r.key} className={line + ' border-t border-[var(--border)] py-3'}>
                  <input
                    type="checkbox"
                    aria-label={'选择 ' + r.name}
                    checked={selection.includes(r.key)}
                    onChange={(e) =>
                      select(e.target.checked ? [...selection, r.key] : selection.filter((k) => k !== r.key))
                    }
                  />
                  <div className="min-w-32 flex-1">
                    <div className="break-all font-medium text-[var(--text)]">{r.name}</div>
                    <span>
                      {r.project} · {r.type === 'chat' ? '对话 · ' + r.ids.length + ' 条时间线' : '时间线'} ·{' '}
                      {size(r.bytes)}
                    </span>
                    {r.reason && <div className="text-amber-600">{r.reason}</div>}
                  </div>
                  <span
                    title={
                      '删除于 ' + new Date(r.at).toLocaleString() + '，到期于 ' + new Date(r.expires).toLocaleString()
                    }
                    className={ms < 86400000 ? 'text-red-500' : ms < 259200000 ? 'text-orange-500' : ''}
                  >
                    {r.pending ? '等待继续清理' : remaining(ms)}
                  </span>
                  <SettingsButton disabled={running || r.pending} onClick={() => apply('restore', [r])}>
                    恢复
                  </SettingsButton>
                  <button
                    type="button"
                    disabled={running || !!r.reason}
                    className="text-red-500 disabled:opacity-40"
                    onClick={() => apply('purge', [r])}
                  >
                    彻底删除
                  </button>
                </div>
              );
            })}
            {!rows.length && <p>没有匹配项</p>}
          </div>
          <div className={line + ' mt-3'}>
            <label>
              <input
                type="checkbox"
                checked={!!rows.length && picked.length === rows.length}
                onChange={(e) => select(e.target.checked ? rows.map((r) => r.key) : [])}
              />{' '}
              全选当前列表 ({picked.length})
            </label>
            <SettingsButton disabled={running || !picked.length} onClick={() => apply('restore', picked)}>
              批量恢复
            </SettingsButton>
            <button
              type="button"
              className="text-red-500 disabled:opacity-40"
              disabled={running || !picked.length}
              onClick={() => apply('purge', picked)}
            >
              删除所选
            </button>
            <button
              type="button"
              className="ml-auto text-red-500"
              disabled={running}
              onClick={() => apply('purge', all)}
            >
              清空回收站
            </button>
          </div>
        </>
      ) : (
        state && !state.errors.length && <p>回收站为空</p>
      )}
      {!!state?.history.length && (
        <details className="mt-3">
          <summary>最近操作记录</summary>
          {state.history.map((r, i) => (
            <p key={i} className="mt-1">
              {new Date(r.at).toLocaleString()} ·{' '}
              {r.action === 'restore' ? '恢复' : r.action === 'check' || r.action === 'sweep' ? '到期清理' : '手动删除'}{' '}
              {r.count} 项 · 跳过 {r.skipped} 项{' '}
              {r.action !== 'restore' && ' · 清除 ' + size(r.bytes) + ' · 保留 ' + size(r.kept)}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
