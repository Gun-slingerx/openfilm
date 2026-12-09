import { estimateUsageCost } from '../lib/turn-usage-cost';
import React from 'react';
import { app } from '../app-bridge';
import { useTokenUsagePrefs } from '../lib/developer';

type Usage = { input: number; output: number; cached: number; requests: number; partial: boolean; reportedCost: number | null };

/** Only visible, settled turns are read. Disabling the switch unmounts this entirely. */
export function TurnUsage({ project, turnId, live }: { project: string; turnId: string; live: boolean }) {
  const prefs = useTokenUsagePrefs();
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
  const rates = prefs.tokenRates;
  const cost = estimateUsageCost(usage, rates);
  const text = live ? 'Token：完成后统计' : failed || (usage && !usage.requests) ? 'Token：服务未提供用量'
    : !usage ? 'Token：读取中…'
      : `${usage.partial ? '部分记录 · ' : ''}输入 ${usage.input.toLocaleString()} · 输出 ${usage.output.toLocaleString()} Token · ${cost == null ? '费用暂不可估算' : `预估 US$${cost.toFixed(4)}`}`;
  return <span ref={ref} data-turn-usage="" className="basis-full text-[11px] text-[var(--text-muted)]" title={usage ? `汇总 ${usage.requests} 次模型调用；输入包含缓存读取 ${usage.cached.toLocaleString()} Token。${usage.reportedCost != null ? '费用来自服务返回记录' : rates ? '费用按开发者设置的统一参考单价估算' : '可在开发者设置填写参考单价'}，不代表订阅额度扣减或实际账单。未记录的工具服务费用不计入。` : undefined}>{text}</span>;
}
