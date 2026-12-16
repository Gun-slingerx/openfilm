import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, GalleryVerticalEnd, Pause, Play, RotateCcw, Search, Star, X } from 'lucide-react';
import { mountGroup } from '@openfilm/film/page';
import { templates, type Group } from '../lib/caption-group-edit';
import {
  captionTemplates,
  partsFor,
  templateDraft,
  type CaptionTemplate,
} from '../lib/caption-templates';
import type { GroupEditor } from './CaptionGroupEditor';
import css from './caption-library.css?inline';

export type CaptionTrial = {
  show: (group: Group | null) => void;
  play: (start: number, end: number) => void;
  pause: () => void;
  playing: boolean;
};
type Props = {
  editor?: GroupEditor;
  trial?: CaptionTrial;
  inline?: boolean;
  close: () => void;
};
const storageKey = 'cutflow.caption-library.v1.';
function saved(key: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(storageKey + key) ?? '[]');
    return Array.isArray(list) ? list.filter((id) => captionTemplates.some((t) => t.id === id)) : [];
  } catch {
    return [];
  }
}
function useList(key: string) {
  const [ids, set] = React.useState(() => saved(key));
  function update(list: string[]) {
    set(list);
    try {
      localStorage.setItem(storageKey + key, JSON.stringify(list));
    } catch {
      /* available for this dialog */
    }
  }
  return [ids, update] as const;
}

// Size and animate the same resolved group that the film receives. No timeline edits here.
function Drawing({
  group,
  duration,
  playing,
  card,
  replay = 0,
}: {
  group: Group;
  duration: number;
  playing: boolean;
  card?: boolean;
  replay?: number;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const time = React.useRef(0),
    last = React.useRef({ group, replay });
  React.useLayoutEffect(() => {
    const layer = ref.current!;
    if (last.current.group !== group || last.current.replay !== replay) {
      time.current = 0;
      last.current = { group, replay };
    }
    let animation = 0;
    function render() {
      cancelAnimationFrame(animation);
      layer.replaceChildren();
      if (!layer.clientWidth || !layer.clientHeight) return;
      const { box, draw } = mountGroup(
        layer,
        card ? { ...group, x: 50, y: 50, align: 'center' } : group
      );
      box.style.position = 'absolute';
      if (card && !playing) {
        time.current = 0;
        draw(duration, 1);
        return;
      }
      let tick = performance.now();
      function frame(now: number) {
        time.current = (time.current + (now - tick) / 1000) % (duration + 0.32);
        tick = now;
        const at = Math.min(time.current, Math.max(0, duration - 0.001));
        draw(at, duration - at);
        layer.style.setProperty('--progress', String(at / duration));
        if (playing) animation = requestAnimationFrame(frame);
      }
      frame(tick);
    }
    render();
    const observer = new ResizeObserver(render);
    observer.observe(layer);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(animation);
      layer.replaceChildren();
    };
  }, [group, duration, playing, replay, card]);
  return <div className="ctl-drawing" ref={ref} />;
}

export function CaptionLibraryEntry() {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button className="library-nav-item" type="button" onClick={() => setOpen(true)}>
        <GalleryVerticalEnd size={16} />
        <span>组合字幕</span>
      </button>
      {open && <CaptionTemplateLibrary close={() => setOpen(false)} />}
    </>
  );
}
export function CaptionTemplateLibrary({ editor, trial, inline = !!trial, close }: Props) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const cue = editor?.cue,
    prior = editor?.group;
  const [query, search] = React.useState(''),
    [category, filter] = React.useState(''),
    [tab, show] = React.useState('全部');
  const [favorites, saveFavorites] = useList('favorites'),
    [recent, saveRecent] = useList('recent');
  const [selected, select] = React.useState(
    () => captionTemplates.find((t) => t.preset === prior?.preset) ?? captionTemplates[0]!
  );
  const [hover, setHover] = React.useState(''),
    [playing, play] = React.useState(true),
    [round, replay] = React.useState(0);
  const [trying, setTrying] = React.useState(false);
  const [pending, setPending] = React.useState(false),
    [error, setError] = React.useState('');
  const [split, setSplit] = React.useState<string | null>(null);
  const duration = cue ? cue.end - cue.start : 2.6;
  const entries = React.useMemo(
    () =>
      captionTemplates.map((t) => ({
        t,
        draft: templateDraft(t, cue, prior),
        sample: templateDraft(t)!,
      })),
    [cue, prior]
  );
  const visible = entries.filter(
    ({ t }) =>
      (!category || category === t.preset) &&
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((q) => t.search.includes(q)) &&
      (tab === '全部' || (tab === '收藏' ? favorites : recent).includes(t.id))
  );
  if (tab === '最近使用') visible.sort((a, b) => recent.indexOf(a.t.id) - recent.indexOf(b.t.id));
  const text = split ?? partsFor(selected, cue, prior).join('|');
  const draft = React.useMemo(
    () => templateDraft(selected, cue, prior, text.split('|')),
    [selected, cue, prior, text]
  );
  React.useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, []);
  const showGroup = trial?.show;
  const stop = trial?.pause;
  React.useLayoutEffect(() => {
    if (!showGroup || !trying) return;
    showGroup(draft?.group ?? null);
  }, [showGroup, trying, draft]);
  React.useLayoutEffect(() => {
    if (!showGroup || !trying) return;
    return () => {
      stop?.();
      showGroup(null);
    };
  }, [showGroup, stop, trying]);
  function replayTrial() {
    if (trial && cue) trial.play(cue.start, cue.end);
    else {
      play(true);
      replay((n) => n + 1);
    }
  }
  function choose(t: CaptionTemplate, valid: boolean) {
    if (pending) return;
    select(t);
    setSplit(null);
    setError('');
    setTrying(true);
    if (inline && !trial) setHover(t.id);
    if (valid) replayTrial();
    else trial?.pause();
  }
  async function apply(t: CaptionTemplate, d: ReturnType<typeof templateDraft>) {
    if (!editor || !d || pending || editor.locked) return;
    setPending(true);
    try {
      if (await editor.applyTemplate(d.group)) {
        saveRecent([t.id, ...recent.filter((id) => id !== t.id)].slice(0, 12));
        close();
      } else setError('字幕未写入，请检查当前字幕是否有变化。');
    } catch {
      setError('应用失败，请检查字幕轨状态。');
    } finally {
      setPending(false);
    }
  }
  const isPlaying = trial ? trial.playing : playing;
  const content = (
    <div className="ctl-main">
      <section>
        <div className="ctl-tools">
          {['全部', '收藏', '最近使用'].map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => show(name)}>
              {name}
            </button>
          ))}
          <label>
            <Search size={15} />
            <input
              type="search"
              aria-label="搜索模板"
              placeholder="搜索名称、使用场景"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        </div>
        {inline && (
          <div className="ctl-category">
            <select aria-label="模板分类" value={category} onChange={(e) => filter(e.target.value)}>
              <option value="">全部分类</option>
              {Object.entries(templates).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <span>{visible.length} 款模板</span>
          </div>
        )}
        <div className="ctl-tags">
          {[['', '全部分类'], ...Object.entries(templates)].map(([id, label]) => (
            <button key={id} aria-pressed={category === id} onClick={() => filter(id!)}>
              {label}
            </button>
          ))}
        </div>
        <div className="ctl-grid" key={category + tab + query}>
          {visible.map(({ t, draft: d, sample }) => (
            <div
              key={t.id}
              className="ctl-card"
              data-skin={t.skin}
              onMouseEnter={() => setHover(t.id)}
              onMouseLeave={() => setHover('')}
            >
              <button
                className="ctl-tile"
                aria-label={t.name}
                aria-pressed={(!trial || trying) && selected.id === t.id}
                onFocus={() => setHover(t.id)}
                onBlur={() => setHover('')}
                onClick={() => choose(t, !!d)}
              >
                <div className="ctl-art">
                  <Drawing
                    group={(d ?? sample).group}
                    card
                    playing={hover === t.id}
                    duration={d ? duration : 2.6}
                  />
                  {!d && <small>示例</small>}
                </div>
                <div className="ctl-name">
                  {t.name}
                  {(!trial || trying) && selected.id === t.id && <Check size={15} />}
                </div>
              </button>
              <button
                className="ctl-star"
                aria-label={t.name + '收藏'}
                aria-pressed={favorites.includes(t.id)}
                onClick={() =>
                  saveFavorites(
                    favorites.includes(t.id)
                      ? favorites.filter((id) => id !== t.id)
                      : [...favorites, t.id]
                  )
                }
              >
                <Star size={15} fill={favorites.includes(t.id) ? 'currentColor' : 'none'} />
              </button>
            </div>
          ))}
          {!visible.length && (
            <div className="ctl-empty">
              {query || category
                ? '没有匹配的模板'
                : tab === '收藏'
                ? '点击卡片上的星标收藏模板'
                : '应用后的模板会显示在这里'}
              <button
                onClick={() => {
                  search('');
                  filter('');
                  show('全部');
                }}
              >
                查看全部模板
              </button>
            </div>
          )}
        </div>
      </section>
      {inline && !editor ? (
        <div className="ctl-hint">选中一条字幕，在「动画」旁的「组合模板库」试看并应用</div>
      ) : trial && !trying ? (
        <div className="ctl-hint">点击模板，在中间画面试看当前字幕</div>
      ) : (
        <aside>
          <div className="ctl-title">
            <strong>{selected.name}</strong>
            <span>{templates[selected.preset]}</span>
          </div>
          {!trial && (
            <div className="ctl-stage">
              <div
                className="ctl-frame"
                style={{ aspectRatio: '9 / 16', width: 'min(100cqw, 56.25cqh)' }}
              >
                {draft && (
                  <Drawing group={draft.group} duration={duration} playing={playing} replay={round} />
                )}
              </div>
            </div>
          )}
          <div className="ctl-controls">
            <button
              aria-label={isPlaying ? '暂停' : '播放'}
              disabled={!draft}
              onClick={() => (trial ? (isPlaying ? trial.pause() : replayTrial()) : play(!playing))}
            >
              {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <button aria-label="重新播放" disabled={!draft} onClick={replayTrial}>
              <RotateCcw size={15} />
            </button>
            <span>
              {draft?.timing} · {duration.toFixed(2)} 秒
            </span>
          </div>
          {cue ? (
            <>
              <label className="ctl-parts">
                用 | 调整分段，保留原文
                <textarea rows={2} value={text} onChange={(e) => setSplit(e.target.value)} />
              </label>
              <div role="status">
                {error ||
                  (editor?.locked
                    ? '字幕轨已锁定'
                    : !draft
                    ? '请检查分段是否符合模板和原文。'
                    : prior?.recall && !draft.group.recall
                    ? '重新分段将移除原来的对比前项。'
                    : '仅预览，应用后可撤销。')}
              </div>
              <div className="ctl-actions">
                <button disabled={pending} onClick={() => setTrying(false)}>
                  取消试看
                </button>
                <button
                  className="ctl-primary"
                  disabled={pending || !draft || editor?.locked}
                  onClick={() => void apply(selected, draft)}
                >
                  应用到当前字幕
                </button>
              </div>
            </>
          ) : (
            <p>选中一条字幕，在「动画」旁的「组合模板库」试看并应用。</p>
          )}
        </aside>
      )}
    </div>
  );
  if (inline)
    return (
      <div
        className="ctl ctl-inline"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && trying && !pending) {
            e.stopPropagation();
            setTrying(false);
          }
        }}
      >
        <style>{css}</style>
        {content}
      </div>
    );
  return createPortal(
    <dialog
      ref={dialog}
      aria-label="组合字幕模板库"
      className="ctl"
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <style>{css}</style>
      <header>
        <GalleryVerticalEnd size={20} />
        <strong>组合字幕模板库</strong>
        <span>9 种结构 · {captionTemplates.length} 款内置模板</span>
        <button aria-label="关闭" disabled={pending} onClick={close}>
          <X size={19} />
        </button>
      </header>
      {content}
    </dialog>,
    document.body
  );
}
