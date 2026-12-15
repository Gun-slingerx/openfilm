import { elapsed, type summarizeBatch } from '../lib/batch-report';

export function TimelineBatchReport({
  report,
  open,
}: {
  report: ReturnType<typeof summarizeBatch>;
  open: (timeline: string) => void;
}) {
  const { details, total, done } = report;
  return (
    <section aria-label="多时间线剪辑汇总" className="rounded-xl border border-[var(--border)] px-4 text-sm" data-timeline-report>
      <header className="flex flex-wrap items-baseline justify-between gap-2 py-3">
        <strong>
          剪辑汇总 · 已完成 {done}/{details.length}
        </strong>
        <span className="text-xs text-[var(--text-muted)]">{total == null ? '总耗时未知' : '累计用时 ' + elapsed(total)}</span>
      </header>
      {details.map((row) => (
        <div className="border-t border-[var(--border)] py-3" key={row.timeline}>
          <div className="flex flex-wrap items-baseline gap-2">
            <button
              type="button"
              className="min-w-0 break-words font-medium underline underline-offset-4"
              onClick={() => open(row.timeline)}
            >
              {row.name}
            </button>
            <span className="text-xs">{row.state}</span>
            {row.state !== '等待中' && (
              <span className="ml-auto text-xs tabular-nums text-[var(--text-muted)]">{elapsed(row.elapsedMs)}</span>
            )}
          </div>
          {row.result && <div className="mt-1 break-words text-[var(--text-muted)]">{row.result}</div>}
        </div>
      ))}
    </section>
  );
}
