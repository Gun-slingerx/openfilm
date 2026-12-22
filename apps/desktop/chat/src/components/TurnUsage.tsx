import React from 'react';
import { app } from '../app-bridge';
import { usageSummary, type SpeechProgress } from '@/lib/speech-edit';

type Usage = { input: number; output: number; cached: number; requests: number; partial: boolean };

/** Live progress comes from the tool events. Only visible, settled turns read the usage log. */
export function TurnUsage({ project, turnId, live, progress }: { project: string; turnId: string; live: boolean; progress?: SpeechProgress }) {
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
  const checkpoint = progress && usageSummary(progress);
  const text = live ? checkpoint || '完成后统计'
    : usage?.requests ? usageSummary(usage)
      : checkpoint ? '阶段记录 · ' + checkpoint
        : failed ? '用量读取失败' : usage ? '暂无用量记录' : '读取中…';
  return <span ref={ref} data-turn-usage="" className="basis-full text-[11px] text-[var(--text-muted)]" title="输入包含缓存读取，斜线后为预算上限。">Token · {text}</span>;
}
