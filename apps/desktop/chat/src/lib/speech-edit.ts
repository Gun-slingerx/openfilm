/** User intent only. The expanded prompt also contains skills, history and application instructions. */
export interface SpeechRoute {
  request: string;
  skills: string[];
  hasReferences: boolean;
  fixedTimelineId?: string;
  folderBatch?: boolean;
}

export interface SpeechBatchTarget {
  timeline: string;
  request: string;
  folder: boolean;
}

export function speechRoute(message: {
  instruction: string;
  skills: string[];
  refs: unknown[];
  files: unknown[];
  fixedTarget?: boolean;
  batchTarget?: SpeechBatchTarget;
}): SpeechRoute | undefined {
  const target = message.fixedTarget ? message.batchTarget : undefined;
  // Old saved batch messages have no explicit timeline ID. Never infer one from prompt text.
  if (message.fixedTarget && !target?.timeline) return undefined;
  return {
    request: target?.request ?? message.instruction,
    skills: message.skills,
    hasReferences: message.refs.length > 0 || message.files.length > 0,
    ...(target ? { fixedTimelineId: target.timeline, folderBatch: target.folder } : {}),
  };
}

const counters = ['elapsedMs', 'maxMs', 'requests', 'maxRequests', 'input', 'maxInput', 'output', 'maxOutput', 'cached'] as const;
export type SpeechProgress = { stage: string; timeline?: string; route?: string; partial?: boolean } & Partial<Record<typeof counters[number], number>>;

/** Only persist the summary fields. Raw tool inputs and model responses stay out of chat history. */
export function speechProgress(meta: unknown): SpeechProgress | undefined {
  const value = (meta as { cutflowSpeech?: Record<string, unknown> } | null)?.cutflowSpeech;
  if (typeof value?.stage !== 'string' || !value.stage.trim()) return undefined;
  const progress: SpeechProgress = { stage: value.stage.trim().slice(0, 100) };
  if (value.partial === true) progress.partial = true;
  for (const key of ['timeline', 'route'] as const) {
    const label = value[key];
    if (typeof label === 'string' && label.trim()) progress[key] = label.trim().slice(0, 80);
  }
  for (const key of counters) {
    const count = value[key];
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) progress[key] = Math.round(count);
  }
  return progress;
}

export function usageSummary(usage: {
  requests?: number; input?: number; output?: number; cached?: number;
  maxRequests?: number; maxInput?: number; maxOutput?: number; partial?: boolean; stage?: string;
}): string {
  const count = (value: number, max?: number) => value.toLocaleString() + (max ? '/' + max.toLocaleString() : '');
  const { requests, input, cached, output } = usage;
  return [
    usage.partial && (usage.stage ? '含预留额度' : '部分记录'),
    requests != null && `模型调用 ${count(requests, usage.maxRequests)} 次`,
    input != null && `输入 ${count(input, usage.maxInput)}`,
    input != null && cached != null && `缓存读取 ${count(cached)} · 非缓存 ${count(Math.max(0, input - cached))}`,
    output != null && `输出 ${count(output, usage.maxOutput)}`,
  ].filter(Boolean).join(' · ');
}
