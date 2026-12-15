export type ReportRow = {
  timeline: string;
  name: string;
  turnId: string;
  state: string;
  result?: string;
  elapsedMs?: number;
};

type FilmClip = { src: string; sound?: boolean; disabled?: boolean; at?: number; time?: number[]; speed?: number };
type FilmTrack = { clips?: FilmClip[]; hidden?: boolean; captions?: { src: string } };

// Measure the video spans in timeline seconds. An untrimmed source has no known end here.
export async function filmResult(tracks: FilmTrack[], readCaption: (src: string) => Promise<string>) {
  const visible = tracks.filter((track) => !track.hidden);
  const clips = visible.flatMap((track) => track.clips ?? []).filter((c) => !c.disabled);
  const videos = clips.filter((c) => !c.sound && /\.(mp4|mov|m4v|mkv|avi|webm|mts|m2ts)(?:[?#].*)?$/i.test(c.src));
  const audio = clips.filter((c) => c.sound || /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)(?:[?#].*)?$/i.test(c.src));
  const captions = visible.filter((t) => t.captions).length;
  const parts = [];
  if (videos.length) {
    const end = videos.reduce(
      (max, c) => Math.max(max, (c.at ?? 0) + ((c.time?.[1] ?? NaN) - (c.time?.[0] ?? 0)) / (c.speed ?? 1)),
      0
    );
    if (Number.isFinite(end) && end > 0) parts.push('视频 ' + Math.round(end * 100 + 1e-9) / 100 + ' 秒');
    parts.push(videos.length + ' 段视频');
  }
  if (captions) {
    try {
      const files = await Promise.all(visible.flatMap((t) => (t.captions ? [readCaption(t.captions.src)] : [])));
      const cues = files.reduce((n, text) => n + (text.match(/^\s*(?:\d+:)?\d{2}:\d{2}[.,]\d{3}[ \t]+-->/gm)?.length ?? 0), 0);
      parts.push(cues + ' 条字幕');
    } catch {
      parts.push(captions + ' 条字幕轨');
    }
  }
  if (audio.length) parts.push(audio.length + ' 段音频');
  return parts.join(' · ');
}

export function elapsed(ms: number | undefined) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '耗时未知';
  const seconds = Math.round(ms / 1000);
  if (!seconds) return '不足 1 秒';
  return [
    seconds >= 3600 && Math.floor(seconds / 3600) + ' 小时',
    seconds >= 60 && (Math.floor(seconds / 60) % 60) + ' 分',
    (seconds % 60) + ' 秒',
  ]
    .filter(Boolean)
    .join(' ');
}

type RecordEntry = {
  turn: { id: string; createdAt: string; updatedAt: string; status: string; changesUndone?: boolean };
  items: { kind: string; text?: string }[];
};

export function summarizeBatch(rows: ReportRow[], records: Map<string, RecordEntry>) {
  const details = rows.map((row) => {
    const saved = records.get(row.turnId);
    const turn = saved?.turn;
    const ms = row.elapsedMs ?? (turn ? Date.parse(turn.updatedAt) - Date.parse(turn.createdAt) : NaN);
    const state = turn?.changesUndone
      ? '已撤销'
      : row.state === '执行中'
      ? '待核对'
      : row.state === '待重试' && turn?.status === 'cancelled'
      ? '已停止'
      : row.state;
    const text = saved?.items?.findLast((item) => item.kind === 'text' && item.text?.trim())?.text;
    const brief = text
      ?.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*#`]/g, '')
      .trim()
      .split(/[。\n]/)[0]
      ?.slice(0, 120);
    const result = state === '已完成' ? row.result || brief || '详见该时间线的回复' : '';
    return { ...row, state, result, elapsedMs: Number.isFinite(ms) && ms >= 0 ? ms : undefined };
  });
  const timed = details.filter((r) => r.state !== '等待中');
  const total = timed.length && timed.every((r) => r.elapsedMs != null) ? timed.reduce((sum, r) => sum + r.elapsedMs!, 0) : undefined;
  return { details, total, done: details.filter((r) => r.state === '已完成').length };
}
