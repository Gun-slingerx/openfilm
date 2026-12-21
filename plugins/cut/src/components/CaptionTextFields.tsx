import React from 'react';
import { createPortal } from 'react-dom';
import { cuePlain } from '@openfilm/film/page';
import type { GroupEditor } from './CaptionGroupEditor';

export type CaptionPopup = { key: string; index: number; x: number; y: number };

export function CaptionTextFields({
  editor,
  popup,
  close,
}: {
  editor: NonNullable<GroupEditor>;
  popup?: CaptionPopup;
  close?: () => void;
}) {
  const { cue, group, locked } = editor;
  const original = group?.elements.map((e) => e.text) ?? [cuePlain(cue.text)];
  const [draft, setDraft] = React.useState(original);
  const [saving, setSaving] = React.useState(false);
  const done = React.useRef(false);
  const box = React.useRef<HTMLDivElement>(null);
  // Keep the exact track revision from the start of typing. A later style change
  // while idle must not make the next text edit use an obsolete track.
  const initial = React.useRef(editor);
  if (!draft.some((word, i) => word !== original[i])) initial.current = editor;
  const [error, setError] = React.useState('');
  React.useLayoutEffect(() => {
    if (!popup || !box.current) return;
    const el = box.current;
    const r = el.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, popup.x - r.width / 2)) + 'px';
    el.style.top = Math.max(8, popup.y + r.height + 16 < innerHeight ? popup.y + 8 : popup.y - r.height - 8) + 'px';
    const fields = el.querySelectorAll('textarea');
    const target = fields[popup.index] ?? fields[0];
    target?.focus({ preventScroll: true });
    target?.select();
    if (group && popup.index >= 0) initial.current.select(popup.index);
  }, [popup]);
  const cancel = () => {
    if (saving) return;
    done.current = true;
    setDraft(original);
    setError('');
    close?.();
    if (!popup) box.current?.querySelector<HTMLTextAreaElement>('textarea:focus')?.blur();
  };
  const commit = async () => {
    if (done.current || locked) return;
    const words = draft.map((word, i) => (word === original[i] ? word : word.trim()));
    if (
      words.some((word, i) => word !== original[i] && (!word || (group ? /[<>\r\n]/.test(word) : /\n\s*\n/.test(word))))
    ) {
      setError(group ? '每个片段都需要文字，不能包含换行或尖括号。' : '字幕不能为空或含有空行。');
      return;
    }
    done.current = true;
    if (words.every((word, i) => word === original[i])) {
      setDraft(original);
      close?.();
      return;
    }
    setSaving(true);
    const saved = await initial.current.editWords(words);
    setSaving(false);
    if (saved) {
      setDraft(words);
      close?.();
    } else {
      done.current = false;
      setError('字幕未保存，请重新选择后再试。');
    }
  };
  const content = (
    <div
      ref={box}
      data-caption-edit={popup ? 'inline' : 'panel'}
      className={
        popup
          ? 'fixed z-[9999] grid w-[320px] max-w-[95vw] max-h-[85vh] overflow-auto gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 text-[var(--text)] shadow-xl'
          : 'grid gap-1.5 max-h-[38vh] overflow-auto'
      }
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        void commit();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
        if (e.key === 'Enter' && e.target instanceof HTMLTextAreaElement && (group || !e.shiftKey)) {
          e.preventDefault();
          e.target.blur();
        }
      }}
    >
      <span className="text-xs font-medium">{group ? '组合字幕文字' : '字幕文字'}</span>
      {draft.map((word, i) => (
        <label key={i} className="flex items-center gap-2 text-xs">
          {group && <span className="text-[var(--text-muted)]">{i + 1}</span>}
          <textarea
            data-caption-words=""
            aria-label={group ? '字幕片段 ' + (i + 1) : '字幕文字'}
            disabled={locked}
            readOnly={saving}
            maxLength={group ? 120 : undefined}
            rows={group ? 1 : 2}
            className="min-w-0 flex-1 resize-y rounded-md bg-[var(--bg-field)] px-2.5 py-2 text-[13px] leading-5 text-[var(--text)] outline-none ring-1 ring-inset ring-[var(--border)] focus:ring-[var(--accent)]"
            value={word}
            onFocus={() => {
              if (!saving) done.current = false;
            }}
            onChange={(e) => {
              const value = e.currentTarget.value;
              setError('');
              setDraft(draft.map((x, j) => (i === j ? value : x)));
            }}
          />
        </label>
      ))}
      {error && (
        <span role="alert" className="text-xs text-red-500">
          {error}
        </span>
      )}
      {(popup || error) && (
        <div className="flex items-center justify-end gap-3 text-xs">
          <button type="button" disabled={saving} onMouseDown={(e) => e.preventDefault()} onClick={cancel}>
            取消
          </button>
          <button
            type="button"
            disabled={saving}
            onMouseDown={(e) => e.preventDefault()}
            className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-white"
            onClick={() => void commit()}
          >
            确定
          </button>
        </div>
      )}
    </div>
  );
  return popup ? createPortal(content, document.body) : content;
}
