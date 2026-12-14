import React from 'react';
import { app } from '../app-bridge';

type Usage = { input: number; output: number; cached: number; requests: number; partial: boolean };

/** Only visible, settled turns are read. Disabling the switch unmounts this entirely. */
export function TurnUsage({ project, turnId, live }: { project: string; turnId: string; live: boolean }) {
  const [usage, setUsage] = React.useState<Usage | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [near, setNear] = React.useState(false);
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { setNear(true); observer.disconnect(); } });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    if (!near || live) return;
    let current = true;
    setUsage(null); setFailed(false);
    if (!app.chat.usage) { setFailed(true); return; }
    void app.chat.usage(project, turnId).then(value => { if (current) setUsage(value); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [project, turnId, live, near]);
  const text = live ? 'Token：完成后统计' : failed ? 'Token：用量读取失败' : (usage && !usage.requests) ? 'Token：暂无用量记录'
    : !usage ? 'Token：读取中…'
      : `${usage.partial ? '部分记录 · ' : ''}输入 ${usage.input.toLocaleString()} · 输出 ${usage.output.toLocaleString()} · 缓存读取 ${usage.cached.toLocaleString()} Token`;
  return <span ref={ref} data-turn-usage="" className="basis-full text-[11px] text-[var(--text-muted)]" title={usage ? `汇总 ${usage.requests} 次模型调用；输入包含缓存读取 ${usage.cached.toLocaleString()} Token。` : undefined}>{text}</span>;
}
