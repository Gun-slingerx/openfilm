import React from 'react';
import { setCueText, cuePlain, type Vtt, type VttCue } from '@openfilm/film/page';
import { captionTrackNow, writeCaptionTrack } from '../lib/caption-tracks';
import { cueClipId } from '../lib/caption-blocks';
import {
  clamp,
  convert,
  groupOf,
  groupStyle,
  replaceGroup,
  splitParts,
  templates,
  timing,
  type Group,
  type Part,
} from '../lib/caption-group-edit';
import type { ClipLanes } from './Timeline';

export type EditCaption = (cue: {src:string; id:string}, index:number, x:number, y:number) => void;
type Options = {
  editText?: EditCaption;
  projectId: string;
  src: string;
  id: string;
  vtt: Vtt | null;
  locked: boolean;
  seek: (ms: number) => void;
  error: (s: string) => void;
};
export function useGroupEditor({ editText, projectId, src, id, vtt, locked, seek, error }: Options) {
  const key = JSON.stringify([projectId, src, id]);
  const [state, set] = React.useState({ key, index: -1, expanded: true, setup: false });
  const current = state.key === key ? state : { key, index: -1, expanded: true, setup: false };
  const busy = React.useRef(false);
  const cue = vtt?.cues.find((c) => c.id === id);
  const group = React.useMemo(() => (cue && vtt ? groupOf(vtt, cue) : undefined), [cue, vtt]);
  if (!cue || !vtt) return null;
  const index = group?.elements[current.index] ? current.index : -1;
  const save = async (make: () => Vtt, label = 'plugin.cut.captionTrack.stepLook') => {
    if (locked || busy.current || captionTrackNow(projectId, src) !== vtt) {
      error('字幕已变化或正在保存，请重试');
      return false;
    }
    busy.current = true;
    try {
      const why = await writeCaptionTrack(projectId, src, make(), label);
      if (why) {
        error(why);
        return false;
      }
      return true;
    } catch {
      error('无法保存，请检查分段、字号和入场时间');
      return false;
    } finally {
      busy.current = false;
    }
  };
  const patch = (change: Partial<Group>) => group && save(() => replaceGroup(vtt, cue, { ...group, ...change }));
  const part = (i: number, change: Partial<Part>) =>
    group && patch({ elements: group.elements.map((e, j) => (i === j ? { ...e, ...change } : e)) });
  const select = (i: number, jump = false) => {
    set({ ...current, index: i });
    if (jump && group) {
      const element = group.elements[i < 0 ? group.elements.length - 1 : i];
      seek(Math.round(Math.min(cue.end - 0.001, cue.start + (element?.offset ?? 0) + 0.2) * 1000));
    }
  };
  const toggle = () => set({ ...current, expanded: !current.expanded });
  const edit = (i:number, event:React.MouseEvent) => {
    event.stopPropagation();
    if (!locked) editText?.({src,id},i,event.clientX,event.clientY);
  };
  const lanes: ClipLanes | null =
    group && current.expanded
      ? {
          clipId: cueClipId(src, id),
          height: group.elements.length * 24,
          heads: group.elements.map((e, i) => (
            <button
              type="button"
              key={i}
              onDoubleClick={event => edit(i,event)}
              onClick={() => select(i, true)}
              className="block h-6 w-full truncate px-2 text-left text-[11px]"
            >
              {i + 1} · {e.text}
            </button>
          )),
          body: (px) =>
            group.elements.map((_, i) => (
              <TimingBar
                key={key + i}
                {...{ cue, group, i, px, locked }}
                selected={index === i}
                edit={event => edit(i,event)}
                pick={() => select(i, true)}
                commit={(offset) => void part(i, { offset })}
              />
            )),
        }
      : null;
  return {
    key,
    editWords: (words: string[]) => save(() => {
      const next = setCueText(vtt, id, words.join(''));
      if (!group) return next;
      const updated = next.cues.find(c => c.id === id)!;
      return replaceGroup(next, updated, {
        ...group, elements: group.elements.map((e, j) => ({ ...e, text: words[j]! })),
      });
    }, 'plugin.cut.captionTrack.stepText'),
    applyTemplate: async (draft: Group) => {
      const ok = await save(() => replaceGroup(vtt, cue, draft));
      if (ok) set({ key, index: -1, expanded: true, setup: false });
      return ok;
    },
    group,
    cue,
    locked,
    index,
    select,
    part,
    patch,
    lanes,
    toggle,
    setup: current.setup,
    configure: (setup: boolean) => set({ ...current, setup }),
    remove: async () => {
      if (await save(() => replaceGroup(vtt, cue, null))) set({ ...current, index: -1, setup: false });
    },
    apply: async (preset: string, parts: string[]) => {
      if (await save(() => convert(vtt, cue, preset, parts, group)))
        set({ key, index: -1, expanded: true, setup: false });
    },
  };
}
export type GroupEditor = ReturnType<typeof useGroupEditor>;
function TimingBar({
  cue,
  group,
  i,
  px,
  locked,
  selected,
  edit,
  pick,
  commit,
}: {
  cue: VttCue;
  group: Group;
  i: number;
  px: number;
  locked: boolean;
  selected: boolean;
  edit: (event:React.MouseEvent) => void;
  pick: () => void;
  commit: (offset: number) => void;
}) {
  const e = group.elements[i]!;
  const [draft, set] = React.useState<number | null>(null);
  const drag = React.useRef<number | null>(null);
  const at = draft ?? e.offset;
  return (
    <button
      type="button"
      title={e.text + ' · 拖动调整入场时间'}
      data-group-time={i}
      onDoubleClick={edit}
      className="absolute truncate rounded px-1 text-left text-[11px] text-white"
      style={{
        left: (cue.start + at) * 1000 * px,
        width: Math.max(2, (cue.end - cue.start - at) * 1000 * px),
        top: i * 24 + 2,
        height: 20,
        background: selected ? '#007e88' : '#47666d',
        cursor: locked ? 'default' : 'ew-resize',
        touchAction: 'none',
      }}
      onPointerDown={(ev) => {
        ev.stopPropagation();
        if (ev.button || locked) return;
        ev.currentTarget.setPointerCapture(ev.pointerId);
        drag.current = ev.clientX;
      }}
      onPointerMove={(ev) => {
        if (drag.current !== null) set(timing(group, cue, i, e.offset + (ev.clientX - drag.current) / (1000 * px)));
      }}
      onPointerUp={(ev) => {
        ev.stopPropagation();
        if (drag.current === null) return;
        const offset = Math.abs(ev.clientX - drag.current) < 3 ? e.offset : timing(group, cue, i, e.offset + (ev.clientX - drag.current) / (1000 * px));
        drag.current = null;
        set(null);
        if (offset !== e.offset) commit(offset);
        else pick();
      }}
      onPointerCancel={() => {
        drag.current = null;
        set(null);
      }}
      onClick={(ev) => {
        ev.stopPropagation();
        if (!ev.detail) pick();
      }}
      onKeyDown={(ev) => {
        if (!locked && ['ArrowLeft', 'ArrowRight'].includes(ev.key)) {
          ev.stopPropagation();
          ev.preventDefault();
          commit(timing(group, cue, i, e.offset + (ev.key === 'ArrowLeft' ? -0.01 : 0.01)));
        }
      }}
    >
      {e.text} · +{at.toFixed(2)}s
    </button>
  );
}
const field = 'min-w-0 w-full rounded-md border border-current/15 bg-transparent px-2 py-1.5 text-xs';
function NumberBox({
  name,
  n,
  min,
  max,
  step = 1,
  change,
}: {
  name: string;
  n: number;
  min: number;
  max: number;
  step?: number;
  change: (n: number) => void;
}) {
  return (
    <label className="min-w-0">
      {name}
      <input
        key={n}
        className={field}
        type="number"
        defaultValue={n}
        min={min}
        max={max}
        step={step}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(ev) => {
          const input = ev.currentTarget;
          const value = Number.isFinite(input.valueAsNumber) ? clamp(input.valueAsNumber, min, max) : n;
          input.value = String(value);
          if (value !== n) change(value);
        }}
      />
    </label>
  );
}
const primary = 'rounded-md bg-[#00747c] px-3 py-2 text-xs text-white disabled:opacity-40';
const motions = { none: '无', left: '从左滑入', right: '从右滑入', up: '向上滑入', pop: '弹入', fade: '淡入' };
const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([id, name]) => (
    <option key={id} value={id}>
      {name}
    </option>
  ));
type Editor = NonNullable<GroupEditor>;
function Setup({ editor }: { editor: Editor }) {
  const { cue, group } = editor;
  const plain = cuePlain(cue.text);
  const [preset, choose] = React.useState(group?.preset ?? 'model_number');
  const [text, set] = React.useState(() => (group?.elements.map((e) => e.text) ?? splitParts(plain, preset)).join('|'));
  const parts = text.split('|');
  const valid =
    parts.length >= 2 &&
    parts.length <= (['stack', 'staircase'].includes(preset) ? 6 : ['model_number', 'keyword'].includes(preset) ? 3 : 2) &&
    parts.every((s) => s.trim()) &&
    parts.join('') === plain;
  return (
    <div className="grid gap-2">
      <select
        aria-label="组合模板"
        className={field}
        value={preset}
        onChange={(ev) => {
          const p = ev.target.value;
          choose(p);
          set(
            (group?.elements.length === splitParts(plain, p).length
              ? group.elements.map((e) => e.text)
              : splitParts(plain, p)
            ).join('|')
          );
        }}
      >
        {options(templates)}
      </select>
      <label>
        用 | 分隔各段，保留原文
        <input className={field} value={text} onChange={(ev) => set(ev.target.value)} />
      </label>
      <div className="text-[var(--text-muted)]">
        {!valid
          ? '请检查原文及分段数量'
          : group && group.elements.length === parts.length
          ? '保留入场时间，应用模板样式'
          : '按时长均分入场时间，可在时间轴调整'}
      </div>
      <div className="flex gap-2">
        <button className={primary} disabled={!valid} onClick={() => void editor.apply(preset, parts)}>
          应用组合
        </button>
        <button onClick={() => editor.configure(false)}>取消</button>
      </div>
    </div>
  );
}
export function GroupPanel({ editor, sound, tab = '布局' }: { editor: Editor; tab?: string; sound: (file: File, ms: number) => void }) {
  const { group: g, index: i, cue, part, patch, select } = editor;
  const [saved, refresh] = React.useState(0);
  const [note, message] = React.useState('');
  const presetKey = 'cutflow.captionGroup.style.v1.' + g?.preset + '.' + g?.elements.length;
  const style = React.useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(presetKey) ?? 'null');
    } catch {
      return null;
    }
  }, [presetKey, saved]);
  const el = g?.elements[i];
  if (editor.locked) return <div className="py-3">字幕轨已锁定</div>;
  if (editor.setup)
    return (
      <div className="py-3 text-xs">
        <Setup editor={editor} />
      </div>
    );
  if (!g)
    return (
      <button className={field + ' mt-3'} onClick={() => editor.configure(true)}>
        ＋ 转为组合字幕
      </button>
    );
  const setMotion = (motion: string) => (el ? part(i, { motion }) : patch({ motion }));
  return (
    <div data-group-editor="" className="grid gap-3 py-3 text-xs">

      <div className="flex items-center justify-between">
        <b>{templates[g.preset]}</b>
        <button onClick={() => editor.configure(true)}>更换模板 / 分段</button>
      </div>
      <div className="flex flex-wrap gap-1">
        {['整组', ...g.elements.map((e) => e.text)].map((name, j) => (
          <button
            key={j}
            className={i === j - 1 ? primary : 'max-w-full truncate rounded-md bg-current/5 px-2 py-1'}
            onClick={() => select(j - 1, true)}
          >
            {name}
          </button>
        ))}
      </div>
      {g.recall && (
        <div className="flex items-center justify-between">
          <span>对比前项「{g.recall.text}」</span>
          <button onClick={() => patch({ recall: undefined })}>移除对比</button>
        </div>
      )}
      <button className={field} onClick={editor.toggle}>
        {editor.lanes ? '收起' : '展开'}时间轴子行
      </button>
      <div key={i + tab} className="grid gap-3">
        {tab === '布局' && (
          <div className="grid grid-cols-2 gap-2">
            {el ? (
              <>
                {(['dx', 'dy'] as const).map((k, j) => (
                  <NumberBox
                    key={k}
                    name={j ? '垂直偏移' : '水平偏移'}
                    n={el[k] ?? 0}
                    min={-360}
                    max={360}
                    change={(n) => part(i, { [k]: n })}
                  />
                ))}
                <button className={field + ' col-span-2'} onClick={() => part(i, { dx: 0, dy: 0 })}>
                  恢复自动排列
                </button>
              </>
            ) : (
              <>
                <select
                  className={field + ' col-span-2'}
                  aria-label="对齐"
                  value={g.align}
                  onChange={(ev) => patch({ align: ev.target.value })}
                >
                  {options({ left: '左对齐', center: '居中', right: '右对齐' })}
                </select>
                {(['x', 'y', 'gap', 'rowGap', 'indent'] as const).map((k, j) => (
                  <NumberBox
                    key={k}
                    name={['水平位置 %', '垂直位置 %', '字块间距', '行间距', '逐行缩进'][j]!}
                    n={g[k]}
                    min={j < 2 ? 8 : 0}
                    max={[92, 92, 120, 80, 150][j]!}
                    change={(n) => patch({ [k]: n })}
                  />
                ))}
              </>
            )}
          </div>
        )}
        {tab === '文字' &&
          (el ? (
            <>
              <select
                className={field}
                aria-label="字体"
                value={el.font}
                onChange={(ev) => part(i, { font: ev.target.value })}
              >
                {options({ song: '宋体', heavy: '特粗黑体', sans: '黑体' })}
              </select>
              <NumberBox name="字号" min={24} max={180} n={el.size} change={(size) => part(i, { size })} />
              <label>
                颜色
                <input
                  key={el.color}
                  className="ml-2 align-middle"
                  type="color"
                  defaultValue={el.color}
                  onBlur={(ev) => {
                    if (ev.currentTarget.value !== el.color) part(i, { color: ev.currentTarget.value });
                  }}
                />
              </label>
            </>
          ) : (
            <span>选择上方文字片段进行编辑</span>
          ))}
        {tab === '动画' && (
          <>
            <select
              className={field}
              aria-label="入场动画"
              value={(el ?? g).motion}
              onChange={(ev) => setMotion(ev.target.value)}
            >
              {options(motions)}
            </select>
            <NumberBox
              name="动画时长（秒）"
              min={0}
              max={1}
              step={0.01}
              n={(el ?? g).duration}
              change={(duration) => (el ? part(i, { duration }) : patch({ duration }))}
            />
            {el ? (
              <NumberBox
                name="相对入场（秒）"
                min={timing(g, cue, i, 0)}
                max={timing(g, cue, i, Infinity)}
                step={0.01}
                n={el.offset}
                change={(offset) => part(i, { offset: timing(g, cue, i, offset) })}
              />
            ) : (
              <NumberBox
                name="整组淡出（秒）"
                min={0}
                max={1}
                step={0.01}
                n={g.exit}
                change={(exit) => patch({ exit })}
              />
            )}
          </>
        )}
        {tab === '音效' && (
          <>
            <label className={primary}>
              在入场位置添加音效
              <input
                className="hidden"
                type="file"
                accept="audio/*"
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  if (file) sound(file, Math.round((cue.start + (el?.offset ?? 0)) * 1000));
                  ev.target.value = '';
                }}
              />
            </label>
            <span>添加到独立音轨，之后可单独移动。</span>
          </>
        )}
      </div>
      <div className="flex gap-2">
        <button
          className={field}
          onClick={() => {
            try {
              localStorage.setItem(
                presetKey,
                JSON.stringify(groupStyle(g))
              );
              refresh(saved + 1);
              message('已保存此模板的本机样式');
            } catch {
              message('无法保存本机样式');
            }
          }}
        >
          保存样式
        </button>
        {style && (
          <button
            className={field}
            onClick={() => {
              if (!Array.isArray(style.elements) || style.elements.length !== g.elements.length) return;
              void patch({
                ...style,
                id: g.id,
                preset: g.preset,
                elements: g.elements.map((e, j) => ({ ...style.elements[j], text: e.text, offset: e.offset })),
              });
            }}
          >
            套用样式
          </button>
        )}
      </div>
      {note && <span>{note}</span>}
      <button className={field} onClick={() => void editor.remove()}>
        还原为普通字幕
      </button>
    </div>
  );
}
