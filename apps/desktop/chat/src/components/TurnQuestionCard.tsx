'use client';

/**
 * A question from the agent (ask_user), shown above the composer where error cards appear.
 *
 * As with Claude Code's AskUserQuestion and Codex's request_user_input, the turn waits here: a picked option (or
 * number key), or a line written under "Other", is the result of that tool call and the agent carries on, in the
 * same turn, with no new bubble. The "asked you…" row in the conversation then shows the answer. Closing skips the
 * question and the agent goes on by its own judgment.
 */
import React from 'react';
import { ArrowUp, MessageCircleQuestion } from 'lucide-react';
import type { AgentAsk } from '@openfilm/shared';
import type { LocalAgentAnswer, LocalAgentQuestion } from '@/lib/desktop-bridge';
import { ChoiceRow, ComposerCard, useNumberKeys } from './ComposerCard';
import { useT } from '@/i18n';

export function TurnQuestionCard({
  ask,
  onAnswer,
  onSkip,
  allowOther = true,
}: {
  ask: Pick<AgentAsk, 'question' | 'options'>;
  /** Whether a free answer is allowed (some local agent questions take options only). A question without options always allows one. */
  allowOther?: boolean;
  /** The answer (the picked option's text, or what was written). */
  onAnswer: (text: string) => void;
  /** Closing skips the question. */
  onSkip: () => void;
}) {
  const t = useT();
  const [other, setOther] = React.useState('');
  /* Collapsed: out of the way, but the turn still waits; the card stays as one line with the question */
  const [collapsed, setCollapsed] = React.useState(false);
  const freeTextOnly = ask.options.length === 0;
  const [otherOpen, setOtherOpen] = React.useState(freeTextOnly);
  const canWrite = allowOther || freeTextOnly;
  const inputRef = React.useRef<HTMLInputElement>(null);

  const send = React.useCallback((text: string) => {
    const value = text.trim();
    if (value) onAnswer(value);
  }, [onAnswer]);
  const pickByIndex = React.useCallback((index: number) => {
    const option = ask.options[index];
    if (option) send(option.label);
    else if (canWrite && index === ask.options.length) { setOtherOpen(true); window.setTimeout(() => inputRef.current?.focus(), 0); }
  }, [ask.options, canWrite, send]);
  useNumberKeys(ask.options.length + (canWrite ? 1 : 0), collapsed ? null : pickByIndex);

  return (
    <ComposerCard
      role="dialog"
      icon={<MessageCircleQuestion size={14} />}
      title={ask.question}
      onClose={onSkip}
      collapse={{ collapsed, onToggle: () => setCollapsed((v) => !v), label: t(collapsed ? 'turnAsk.expand' : 'turnAsk.collapse') }}
    >
      <div className="-mx-1 mt-2 flex flex-col gap-0.5">
        {ask.options.map((option, index) => (
          <ChoiceRow
            key={`${index}-${option.label}`}
            index={index + 1}
            label={option.label}
            description={option.description}
            onPick={() => send(option.label)}
          />
        ))}
        {otherOpen ? (
            <form
              className="flex items-center gap-2 px-2 py-1"
              onSubmit={(event) => { event.preventDefault(); send(other); }}
            >
              <input
                ref={inputRef}
                autoFocus={freeTextOnly}
                value={other}
                onChange={(event) => setOther(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape' && !freeTextOnly) setOtherOpen(false); }}
                placeholder={t('turnAsk.otherPlaceholder')}
                className="h-7 min-w-0 flex-1 rounded-lg bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:ring-1 focus:ring-[var(--border-strong)]"
              />
              <button
                type="submit"
                disabled={!other.trim()}
                aria-label={t('turnAsk.send')}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--primary)] text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)] disabled:opacity-30"
              >
                <ArrowUp size={14} />
              </button>
            </form>
          ) : canWrite ? (
            <ChoiceRow
              index={ask.options.length + 1}
              label={<span className="text-[var(--text-muted)]">{t('turnAsk.other')}</span>}
              onPick={() => pickByIndex(ask.options.length)}
            />
          ) : null}
      </div>
    </ComposerCard>
  );
}

/**
 * Questions from a local Claude Code or Codex (see LocalAgentTurn in local-agent-run): possibly several at once.
 * One card steps through them and returns all answers after the last. Closing skips them all.
 */
export function LocalAgentQuestionCard({
  questions,
  onDone,
}: {
  questions: LocalAgentQuestion[];
  onDone: (answers: Record<string, LocalAgentAnswer> | null) => void;
}) {
  const [at, setAt] = React.useState(0);
  const answers = React.useRef<Record<string, LocalAgentAnswer>>({});
  const q = questions[at];
  if (!q) return null;
  if (q.speechReview) return <SpeechReviewCard questions={questions} onDone={onDone} />;
  return (
    <TurnQuestionCard
      key={q.id}
      ask={{ question: q.question, options: q.options }}
      allowOther={q.customId != null}
      onAnswer={(text) => {
        answers.current[q.id] = q.options.some((o) => o.label === text) ? { label: text } : { text };
        if (at + 1 < questions.length) setAt(at + 1);
        else onDone(answers.current);
      }}
      onSkip={() => onDone(null)}
    />
  );
}

type Clip = NonNullable<LocalAgentQuestion['speechReview']>['preview'][number];
function SpeechPreview({ clip }: { clip: Clip }) {
  const [url, setUrl] = React.useState<string>();
  const [failed, setFailed] = React.useState(false);
  const open = async () => {
    try {
      if (!clip.projectId || !clip.src.startsWith('assets/') || clip.src.split('/').includes('..')) throw Error();
      const res = await fetch('/api/projects/' + encodeURIComponent(clip.projectId) + '/files?folder=1');
      const { folder } = await res.json();
      if (!res.ok || !folder) throw Error();
      const path = clip.src.split('/').map(encodeURIComponent).join('/');
      setUrl(new URL(path, folder).href + '#t=' + Math.max(0, clip.start - 1) + ',' + (clip.end + 1));
    } catch { setFailed(true); }
  };
  return <div className="my-1">
    <button type="button" className="text-xs text-[var(--primary)]" onClick={open}>
      ▶ 原片 {clip.index + 1} · {clip.start.toFixed(1)}–{clip.end.toFixed(1)} 秒
    </button>
    {url && !failed && <video className="mt-2 max-h-56 w-full rounded-lg bg-black" controls autoPlay playsInline
      src={url} onError={() => setFailed(true)} onTimeUpdate={e => {
        const v = e.currentTarget;
        if (v.currentTime >= clip.end + 1 && !v.paused) v.pause();
      }}/>}
    {failed && <div>预览不可用，请在对应时间线回听原片。</div>}
  </div>;
}

function SpeechReviewCard({ questions, onDone }: {
  questions: LocalAgentQuestion[];
  onDone: (answers: Record<string, LocalAgentAnswer>) => void;
}) {
  const [answers, setAnswers] = React.useState<Record<string, LocalAgentAnswer>>(() =>
    Object.fromEntries(questions.filter(q => q.speechReview?.selected).map(q => [q.id, { label: q.speechReview!.selected! }])));
  const [collapsed, setCollapsed] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const complete = questions.every(q => {
    const a = answers[q.id];
    return a && ('label' in a || a.text.trim());
  });
  const custom = Object.values(answers).some(a => 'text' in a);
  return <ComposerCard role="dialog" icon={<MessageCircleQuestion size={14}/>}
    title={'等待确认 · ' + questions.length + ' 个剪辑问题'}
    collapse={{ collapsed, onToggle: () => setCollapsed(!collapsed), label: collapsed ? '展开' : '收起' }}>
    <div className="mt-2 max-h-[42vh] overflow-y-auto text-[13px]">
      {questions.map((q, i) => {
        const a = answers[q.id], info = q.speechReview!;
        return <section key={q.id} className="border-t border-[var(--border)] py-3">
          <div className="mb-1 font-semibold">{i + 1} · {q.header}</div>
          <div className="whitespace-pre-line">{q.question}</div>
          {info.preview.map((clip, j) => <SpeechPreview key={j} clip={clip}/>)}
          <p className="my-2 rounded-lg bg-[var(--bg-field)] p-2">{info.ai ? 'AI 建议' : '参考意见'} · {info.reason}</p>
          {info.note && <p className="mb-2">{info.note}</p>}
          {q.options.map((o,j) => <label key={o.label} className="flex cursor-pointer items-center gap-2 py-1">
            <input type="radio" name={q.id} checked={!!a && 'label' in a && a.label === o.label}
              onChange={() => setAnswers({...answers, [q.id]: {label:o.label}})}/>
            {o.label}{j === 0 && <span className="text-xs text-[var(--primary)]">推荐</span>}
          </label>)}
          <input className="mt-1 w-full rounded-lg bg-[var(--bg-field)] px-3 py-2" maxLength={300}
            placeholder="其他意见，匹配到选项后会再次确认" value={a && 'text' in a ? a.text : ''}
            onChange={e => setAnswers({...answers, [q.id]: {text:e.target.value}})}/>
        </section>;
      })}
    </div>
    <div className="mt-2 flex flex-wrap items-center justify-end gap-3 text-[13px]">
      <button type="button" disabled={sent} onClick={() => setAnswers(Object.fromEntries(
        questions.map(q => [q.id,{label:q.options[0].label}])))}>全选推荐项</button>
      <button type="button" disabled={!complete || sent} onClick={() => {setSent(true);onDone(answers);}}
        className="rounded-lg bg-[var(--primary)] px-3 py-2 text-[var(--on-primary)] disabled:opacity-40">
        {custom ? '匹配修改意见' : '确认并继续剪辑'}
      </button>
    </div>
  </ComposerCard>;
}
