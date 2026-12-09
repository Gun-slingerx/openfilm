import { referenceCoverPrompt } from '../../skills/seedream-reference-cover';
import { type LockedPlan } from './LockedCoverPlan';
import { packagingLayers, type PackagingLayer } from '../../../../film/lib/cover-packaging.mjs';
import { referenceUrl, type CoverReference } from './CoverReferences';
/** Seedream designs the complete foreground artwork. The original photo is composited locally,
 * never replaced in packaging mode; whole-image creation is an explicit advanced mode. */
import React from 'react';
import { ArrowUp, Check, CornerDownLeft, Plus, RotateCcw, Sparkles, Square, Wand2, X } from 'lucide-react';
import { useLanguage, useT, useProviders } from 'openfilm/studio/react';
import { nameOf, WRITING_ATTACHMENT_LIMIT, connectService, type ModelPick } from 'openfilm/studio';
import { Tooltip } from 'openfilm/studio/ui';
import { coversApi, libraryLookPage, type CoverLook } from '@openfilm/film/page';
import { CoverLookPreview, type CoverPictureView } from './CoverAi';

/** A design the AI made: a template, its words by their slot's name, its colors by their custom property, and why. */
export type CoverDesign = { look: string; words: Record<string, string>; colors: Record<string, string>; why: string; layers?: PackagingLayer[]; plan?: LockedPlan; artwork?: CoverImage & {box:{x:number;y:number;w:number;h:number}} };
/** A picture the person added to go by: drawn here at once, its place in the project once it is there. */
type Added = { id: string; url: string; path: string | null; failed: boolean };
/** One ask and what came of it: its words, the pictures that went with it (their places, and drawn), its designs. */
export type CoverImage = { path: string; url: string };
const SEEDREAM: ModelPick = { via: 'volcengine', model: 'doubao-seedream-5-5-261028' };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } };
type Round = {
  mode: 'template' | 'image'; pick: ModelPick; image?: CoverImage;
  id: number; asked: string; paths: readonly string[]; pictures: readonly string[]; mine: number;
  state: 'thinking' | 'done' | 'error'; designs: CoverDesign[]; problem: string | null;
};

const LANGUAGE_NAME: Record<string, string> = { 'zh-CN': 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', es: 'Spanish' };
const TIPS = ['tip_title', 'tip_xhs', 'tip_clean', 'tip_bold'] as const;
/** The composer's words grow with what is written, as the chat's do, up to this tall. */
const FIELD = { least: 22, most: 158 };

/** The designs in an answer, the templates and slots it names checked against those there are. */
export function designsOf(text: string, looks: readonly CoverLook[]): CoverDesign[] {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(a, b + 1)); } catch { return []; }
  const list = (parsed as { designs?: unknown })?.designs;
  if (!Array.isArray(list)) return [];
  const out: CoverDesign[] = [];
  for (const d of list) {
    if (!d || typeof d !== 'object') continue;
    const one = d as { layers?: unknown; look?: unknown; words?: unknown; colors?: unknown; why?: unknown };
    const layers = packagingLayers(one.layers);
    if (layers.length) {
      out.push({look:'packaging',words:{},colors:{},why:typeof one.why === 'string'?one.why.slice(0,140):'',layers});
      if (out.length >= 4) break;
      continue;
    }
    const look = looks.find((l) => l.id === one.look);
    if (!look) continue;
    const slots = look.props ?? [];
    const words: Record<string, string> = {};
    for (const [k, v] of Object.entries((one.words ?? {}) as Record<string, unknown>)) {
      if (typeof v === 'string' && slots.some((s) => s.type === 'text' && s.name === k)) words[k] = v.trim().slice(0, 80);
    }
    const colors: Record<string, string> = {};
    for (const [k, v] of Object.entries((one.colors ?? {}) as Record<string, unknown>)) {
      if (typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(v.trim()) && slots.some((s) => s.type === 'var' && s.var === k)) colors[k] = v.trim();
    }
    out.push({ look: look.id, words, colors, why: typeof one.why === 'string' ? one.why.slice(0, 140) : '' });
    if (out.length >= 4) break;
  }
  return out;
}

export function CoverAiDesign({ references = [], onReferences, projectId, looks, stage, cover, picture, picturePath, onApply, onMakeImage, onApplyImage }: {
  onMakeImage?: (request: { prompt: string; refs: readonly string[]; pick: ModelPick; signal: AbortSignal; transparent?: boolean; ratio?: string }) => Promise<CoverImage>;
  onApplyImage?: (image: CoverImage) => Promise<unknown>;
  references?: CoverReference[];
  onReferences?: (items: CoverReference[]) => void;
  /** the film's project, where its agent is asked */
  projectId: string;
  looks: readonly CoverLook[];
  stage: { w: number; h: number };
  /** the cover's shape and where it is shown, said to the agent */
  cover: { ratio: string; name: string; where: string };
  picture: CoverPictureView;
  /** the cover's picture as the project names it (what the agent looks at); null: a color */
  picturePath: string | null;
  nowLook: string | null;
  onApply: (design: CoverDesign) => Promise<unknown> | void;
}) {
  const t = useT();
  const mode = 'image' as const;
  const [imagePick, setImagePick] = React.useState<ModelPick>(SEEDREAM);
  const [zoom, setZoom] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);
  const language = useLanguage();
  const [words, setWords] = React.useState('');
  const [rounds, setRounds] = React.useState<Round[]>([]);
  const [added, setAdded] = React.useState<Added[]>([]);
  const [omittedPicture, setOmittedPicture] = React.useState<string | null>(null);
  const [dropping, setDropping] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const [applied, setApplied] = React.useState<string | null>(null);
  const [applying, setApplying] = React.useState<string | null>(null);
  const stop = React.useRef<AbortController | null>(null);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const files = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const next = React.useRef(1);
  const urls = React.useRef(new Set<string>());
  React.useEffect(() => () => {
    stop.current?.abort();
    for (const u of urls.current) URL.revokeObjectURL(u);
  }, []);
  const thinking = rounds.some((r) => r.state === 'thinking');
  const original = React.useRef<{path:string;url:string|null}|null>(null);
  const appliedPaths = React.useRef(new Set<string>());
  if (picturePath && !appliedPaths.current.has(picturePath)) original.current={path:picturePath,url:picture && !picture.page ? picture.url : null};
  if (!picturePath) original.current=null;
  const basePath=original.current?.path??null;
  const coverOn = basePath != null && omittedPicture !== basePath;
  const coverUrl = original.current?.url??null;
  const uploading = added.some((a) => !a.path && !a.failed);
  const room = WRITING_ATTACHMENT_LIMIT - (coverOn ? 1 : 0) - added.length - references.length;

  /* the words grow with what is written, as the chat's */
  React.useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(FIELD.most, Math.max(FIELD.least, el.scrollHeight))}px`;
  }, [words]);
  /* a new ask, and its designs once they come, scrolled to */
  const last = rounds[rounds.length - 1];
  React.useEffect(() => {
    const el = list.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [rounds.length, last?.state]);
  React.useEffect(() => {
    if (!note) return undefined;
    const timer = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [note]);

  /* pictures added to go by: drawn here at once, put in the project's assets meanwhile (what the agent is shown) */
  const addFiles = (all: readonly File[]) => {
    const pictures = all.filter((f) => f.type.startsWith('image/'));
    const take = pictures.slice(0, Math.max(0, room));
    if (pictures.length > take.length) setNote(t('plugin.cut.covers.aiTooMany').replace('{n}', String(WRITING_ATTACHMENT_LIMIT)));
    for (const file of take) {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      setAdded((was) => [...was, { id, url, path: null, failed: false }]);
      void coversApi.upload(projectId, file).then(
        (path) => setAdded((was) => was.map((a) => (a.id === id ? { ...a, path } : a))),
        () => setAdded((was) => was.map((a) => (a.id === id ? { ...a, failed: true } : a))),
      );
    }
    field.current?.focus();
  };
  const unadd = (id: string) => setAdded((was) => was.filter((a) => a.id !== id));

  const update = (id: number, patch: Partial<Round>) => setRounds((was) => was.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const ask = async (round: Omit<Round, 'id' | 'state' | 'designs' | 'problem'>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const control = new AbortController();
    stop.current = control;
    const id = next.current++;
    setRounds((was) => [...was, { ...round, id, state: 'thinking', designs: [], problem: null }]);
    setApplied(null);
    try {
      if (!onMakeImage) throw new Error('当前工程尚未就绪，请重新打开封面设计。');
      if (round.paths.length <= round.mine) throw new Error('请附加原始底图后再生成封面');
      const prompt=referenceCoverPrompt(round.asked,cover.ratio,LANGUAGE_NAME[language]??language,round.mine);
      const image=await onMakeImage({prompt,refs:round.paths,pick:round.pick,ratio:cover.ratio,signal:control.signal});
      if (!control.signal.aborted) update(id,{state:'done',image});
    } catch (e) {
      if (control.signal.aborted) { update(id, { state: 'error', problem: round.mode === 'image' ? '已停止等待；云端可能仍在处理，请勿立即重复提交。' : t('plugin.cut.covers.aiStopped') }); return; }
      const code = (e as { body?: { code?: unknown } }).body?.code;
      update(id, { state: 'error', problem: code === 'no-agent' || (e as { status?: number }).status === 409 ? t('plugin.cut.covers.aiNoAgent') : e instanceof Error ? e.message : String(e) });
    } finally { inFlight.current = false; }
  };
  /* what is written, with the pictures going with it (they go with this ask, as the chat's do) */
  const send = (said = words.trim(), requestedMode: Round['mode'] = mode) => {
    if (thinking || uploading || inFlight.current) return;
    const mine = [...references.filter(r => r.path).map(r => ({ path: r.path!, url: referenceUrl(r.id, true) })), ...added.filter((a) => a.path)];
    if (mine.length + (coverOn ? 1 : 0) > WRITING_ATTACHMENT_LIMIT) { setNote(`图片总数不能超过 ${WRITING_ATTACHMENT_LIMIT} 张，请移除部分附件。`); return; }
    if (!coverOn) { setNote('请附加原始底图后再生成封面'); return; }
    if (!said.trim()) { setNote('请输入封面标题，或明确说明需要 AI 拟标题'); return; }
    void ask({
      mode: requestedMode, pick: imagePick, asked: said, mine: mine.length,
      paths: [...(coverOn ? [basePath!] : []), ...mine.map((a) => a.path!)],
      pictures: [...(coverOn && coverUrl ? [coverUrl] : []), ...mine.map((a) => a.url)],
    });
    setWords('');
    setAdded([]);
  };
  const again = (r: Round) => {
    if (thinking) return;
    // Retry exactly the captured original inputs, never a newly applied generated image.
    void ask({...r});
  };
  const halt = () => { stop.current?.abort(); setRounds(was => was.map(r => r.state === 'thinking' ? { ...r, state: 'error', problem: '已停止等待；云端可能仍在处理，请勿立即重复提交。' } : r)); };
  const applyImage = async (key: string, image: CoverImage) => {
    const apply = onApplyImage;
    if (applying || !apply) return;
    setApplying(key);
    try { appliedPaths.current.add(image.path); await apply(image); setApplied(key); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setApplying(null); }
  };
  const use = async (key: string, d: CoverDesign) => {
    if (applying != null) return;
    setApplying(key);
    try { await onApply(d); setApplied(key); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); } finally { setApplying(null); }
  };
  const canSend = !thinking && !uploading && (coverOn || words.trim() !== '' || references.length > 0 || added.some((a) => a.path));

  return (
    <div data-cover-ai-design="" className="flex min-h-0 flex-1 flex-col">
      <div className="px-3 pt-2 text-sm font-medium">AI 封面设计</div>
      <p className="px-3 py-2 text-xs text-[var(--text-muted)]">根据底图和参考封面生成完整封面。尽量保持原人物与场景，应用前请对比检查人物细节。</p>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2 [scrollbar-gutter:stable]">
        {!rounds.length ? (
          <div className="flex flex-col pt-4">
            <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[linear-gradient(135deg,var(--accent),color-mix(in_srgb,var(--accent)_40%,#7a3cff))] text-black shadow-[0_8px_24px_color-mix(in_srgb,var(--accent)_30%,transparent)]">
              <Wand2 size={21} />
            </span>
            <h3 className="text-[19px] font-bold leading-tight tracking-[-.01em] text-[var(--text)]">{t('plugin.cut.covers.aiHello')}</h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-muted)]">{t('plugin.cut.covers.aiHelloSub')}</p>
            <div className="mt-5 flex flex-col gap-2">
              {TIPS.map((k) => (
                <button key={k} type="button" onClick={() => send(t(`plugin.cut.covers.${k}`))} disabled={uploading} data-cover-ai-tip={k}
                  className="group flex items-center gap-2.5 rounded-[10px] bg-[var(--bg-field)] px-3 py-2.5 text-left text-[12.5px] text-[var(--text)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:ring-[var(--border-strong)] disabled:opacity-50">
                  <Sparkles size={14} className="shrink-0 text-[var(--accent)]" />
                  <span className="min-w-0 flex-1">{t(`plugin.cut.covers.${k}`)}</span>
                  <ArrowUp size={13} className="shrink-0 rotate-45 text-[var(--text-faint)] opacity-0 transition group-hover:opacity-100" />
                </button>
              ))}
            </div>
          </div>
        ) : rounds.map((r) => (
          <div key={r.id} data-cover-ai-round={r.state} className="flex flex-col gap-3 pb-5 pt-2">
            {/* the ask, as the chat shows a message sent: its pictures, then its words */}
            <div className="flex flex-col items-end gap-1.5">
              {r.pictures.length ? (
                <div className="flex flex-wrap justify-end gap-1.5">
                  {r.pictures.map((u) => <img key={u} src={u} alt="" draggable={false} className="h-12 w-12 rounded-[8px] object-contain ring-1 ring-[var(--border)]" />)}
                </div>
              ) : null}
              <span className="text-xs text-[var(--text-muted)]">{r.pick.model === SEEDREAM.model ? 'Seedream 5.5' : r.pick.model} · {r.mine ? `已附加 ${r.mine} 张参考图（首张为主参考）` : '未使用参考封面'}</span>
              {r.asked ? <div className="max-w-[88%] whitespace-pre-wrap rounded-[12px] bg-[var(--chat-message-bg,var(--bg-pressed))] px-3 py-2 text-[13px] leading-snug text-[var(--text)]" data-cover-ai-asked="">{r.asked}</div> : null}
            </div>
            {r.state === 'thinking' ? (
              <>
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" />{t('plugin.cut.covers.aiThinking')}
                </div>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="block animate-pulse rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 220, animationDelay: `${i * 160}ms` }} />
                ))}
              </>
            ) : null}
            {r.state === 'error' ? (
              <div className="rounded-[10px] bg-[color-mix(in_srgb,var(--err,#e5484d)_12%,transparent)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--text)] ring-1 ring-[color-mix(in_srgb,var(--err,#e5484d)_40%,transparent)]" role="alert">
                {r.problem}
                <button type="button" onClick={() => again(r)} disabled={thinking} className="mt-2 flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] disabled:opacity-50"><RotateCcw size={12} />{t('plugin.cut.covers.aiAgain')}</button>
              </div>
            ) : null}
            {r.state === 'done' && r.image ? <div className="rounded-xl border border-[var(--border)] p-2" data-cover-image-result="">
              <button type="button" aria-label="预览生成封面" onClick={() => setZoom(r.image!.url)} className="block w-full"><img src={r.image.url} alt="生成封面" className="mx-auto max-h-[260px] max-w-full object-contain" /></button>
              <p className="my-2 text-xs text-[var(--text-muted)]">生成图片已保存。应用会替换当前封面图层，可撤销；图内文字不可直接逐字编辑。</p>
              <button type="button" disabled={applying != null || (r.mode === 'template' && applied === `${r.id}-image`)} onClick={() => void applyImage(`${r.id}-image`, r.image!)} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs text-white">{applied === `${r.id}-image` ? '已应用' : r.mode === 'template' ? '应用封面包装' : '应用生成封面'}</button>
            </div> : null}
            {r.state === 'done' ? r.designs.map((d, i) => {
              const look = looks.find((l) => l.id === d.look);
              const key = `${r.id}-${i}`;
              return (
                <div key={key} data-cover-ai-result={d.look} className="overflow-hidden rounded-[12px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]">
                  <button type="button" onClick={() => void use(key, d)} disabled={applying != null} className="group relative block w-full bg-black" style={{ aspectRatio: `${stage.w} / ${stage.h}`, maxHeight: 260 }}>
                    {d.layers ? <PackagingPreview stage={stage} picture={picture} layers={d.layers} artwork={d.artwork} /> : look ? <CoverLookPreview stage={stage} picture={picture} look={libraryLookPage(look)} slots={look.props} words={d.words} colors={d.colors} /> : null}
                    <span className="absolute inset-0 z-[7] bg-black/0 transition group-hover:bg-black/15" />
                  </button>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{d.layers ? '原图包装方案' : look ? nameOf(look.name, language) : ''}</span>
                      {d.why ? <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--text-muted)]">{d.why}</span> : null}
                    </span>
                    <button type="button" onClick={() => void use(key, d)} disabled={applying != null} data-cover-ai-use=""
                      className={`flex h-8 shrink-0 items-center gap-1 rounded-[8px] px-3 text-[12px] font-semibold transition disabled:opacity-50 ${applied === key ? 'bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]' : 'bg-[var(--accent)] text-black hover:brightness-110'}`}>
                      {applying === key ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-black/70 border-t-transparent" /> : applied === key ? <Check size={13} strokeWidth={3} /> : null}
                      {applied === key ? t('plugin.cut.covers.aiUsed') : t('plugin.cut.covers.aiUse')}
                    </button>
                  </div>
                </div>
              );
            }) : null}
            {r.state === 'done' && r === last ? (
              <button type="button" onClick={() => again(r)} disabled={thinking} className="flex h-9 items-center justify-center gap-1.5 rounded-[9px] text-[12.5px] text-[var(--text-muted)] ring-1 ring-[var(--border)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-50" data-cover-ai-again="">
                <RotateCcw size={13} />{t('plugin.cut.covers.aiAgain')}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {/* the composer, as the chat's: what goes with the ask over the words, "+" at the start of the line, sending at its end */}
      <div className="shrink-0 px-3 pb-3 pt-1">
        <div data-cover-ai-composer=""
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
          onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDropping(false); addFiles([...e.dataTransfer.files]); }}
          className={`rounded-[14px] border bg-[var(--chat-composer-bg,var(--bg-raised))] transition-colors duration-150 ${dropping ? 'border-[var(--accent)]' : 'border-[var(--border)] focus-within:border-[var(--border-strong)]'}`}>
          {coverOn || added.length || references.length ? (
            <div className="flex flex-wrap gap-2 px-2.5 pt-2.5" data-cover-ai-pictures="">
              {coverOn ? <Chip url={coverUrl} label={t('plugin.cut.covers.aiCoverPicture')} onPreview={() => coverUrl && setZoom(coverUrl)} removeLabel="移除封面画面" onRemove={() => { if (!thinking) setOmittedPicture(basePath); }} /> : null}
              {references.map((r, i) => <Chip key={r.id} url={referenceUrl(r.id)} label={i === 0 ? '主参考' : `参考 ${i+1}`} onPreview={() => setZoom(referenceUrl(r.id, true))} onPrimary={i ? () => onReferences?.([r, ...references.filter(x => x.id !== r.id)]) : undefined} removeLabel="移除参考封面" onRemove={() => onReferences?.(references.filter(x => x.id !== r.id))} />)}
              {added.map(a => <Chip key={a.id} url={a.url} onPreview={() => setZoom(a.url)} loading={!a.path && !a.failed} failed={a.failed} removeLabel={t('plugin.cut.covers.aiRemovePicture')} onRemove={() => unadd(a.id)} />)}
            </div>
          ) : null}
          {picturePath && !coverOn && <button type="button" disabled={thinking} className="px-3 pt-2 text-xs text-[var(--accent)]" onClick={() => setOmittedPicture(null)}>添加当前封面画面</button>}
          <div className="flex items-end gap-1.5 px-2 py-2.5">
            <Tooltip label={room > 0 ? t('plugin.cut.covers.aiAddPicture') : t('plugin.cut.covers.aiTooMany').replace('{n}', String(WRITING_ATTACHMENT_LIMIT))}>
              <button type="button" aria-label={t('plugin.cut.covers.aiAddPicture')} disabled={room <= 0} onClick={() => files.current?.click()} data-cover-ai-add=""
                className="-my-0.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent">
                <Plus size={16} strokeWidth={1.75} />
              </button>
            </Tooltip>
            <textarea ref={field} value={words} rows={1} data-cover-ai-words="" aria-label={t('plugin.cut.covers.aiDesign')}
              onChange={(e) => setWords(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
                else if (e.key === 'Escape' && thinking) { e.preventDefault(); e.stopPropagation(); halt(); }
              }}
              onPaste={(e) => {
                const got = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
                if (got.length) { e.preventDefault(); addFiles(got); }
              }}
              placeholder={t('plugin.cut.covers.aiDesignHint')}
              className="block min-w-0 flex-1 resize-none bg-transparent text-[13.5px] leading-[22px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
              style={{ height: FIELD.least }} />
            <Tooltip label={thinking ? t('plugin.cut.covers.aiStop') : t('plugin.cut.covers.aiSend')} shortcut={thinking ? 'Esc' : 'Enter'}>
              <button type="button" aria-label={thinking ? t('plugin.cut.covers.aiStop') : t('plugin.cut.covers.aiSend')} data-cover-ai-send=""
                disabled={!thinking && !canSend} onClick={thinking ? halt : () => send()}
                className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:text-[var(--text-faint)] disabled:hover:bg-transparent">
                {thinking ? <Square size={11} fill="currentColor" /> : <CornerDownLeft size={14} />}
              </button>
            </Tooltip>
          </div>
        </div>
        {/* under it, as under the chat: the model it is asked of; the cover's picture put back once taken off */}
        <div className="flex min-h-[30px] items-center gap-1 px-0.5 pt-1">
          <ImageModel pick={imagePick} disabled={thinking} onPick={p => { setImagePick(p); remember('cover.imageModel', JSON.stringify(p)); }} />
          <span className="min-w-0 flex-1" />
          {note ? <span className="min-w-0 truncate text-[11.5px] text-[var(--text-faint)]" role="status">{note}</span>
             : null}
        </div>
        {mode === 'image' && <p className="mt-1 text-[11px] text-[var(--text-muted)]">高清 · 单张 · 按当前封面比例生成。发送后调用所选生图服务。</p>}
        {zoom && <div role="dialog" aria-label="图片预览" aria-modal="true" className="fixed inset-0 z-[10200] flex items-center justify-center bg-black/80 p-12" onClick={() => setZoom(null)} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setZoom(null); } }}><button autoFocus type="button" aria-label="关闭图片预览" className="absolute right-6 top-6 text-white" onClick={() => setZoom(null)}><X /></button><img src={zoom} alt="图片预览" className="max-h-full max-w-full object-contain" onClick={e => e.stopPropagation()} /></div>}
        <input ref={files} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
    </div>
  );
}

/** A picture going with the ask, drawn small: what it is (the cover's own), coming (a spinner), or not taken; × leaves it out. */
function Chip({ url, label, loading = false, failed = false, removeLabel, onRemove, onPreview, onPrimary }: {
  onPreview?: () => void; onPrimary?: () => void;
  url: string | null; label?: string; loading?: boolean; failed?: boolean; removeLabel?: string; onRemove?: () => void;
}) {
  return (
    <span style={{ width: 48, height: 48, minWidth: 48, maxWidth: 48 }} className="group relative inline-flex shrink-0" title={label} data-cover-ai-picture={label ? 'cover' : 'added'}>
      <button type="button" aria-label={`预览${label ?? "附件"}`} onClick={onPreview} className="h-full w-full">{url
        ? <img src={url} alt={label ?? ''} draggable={false} className={`h-full w-full rounded-[8px] object-contain ring-1 ring-[var(--border)] ${loading ? 'opacity-50' : ''}`} />
        : <span className="block h-full w-full rounded-[8px] bg-[var(--bg-field)] ring-1 ring-[var(--border)]" />}</button>
      {label ? <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-b-[8px] bg-black/60 px-1 text-center text-[9.5px] leading-[14px] text-white">{label}</span> : null}
      {loading ? <span className="absolute inset-0 flex items-center justify-center"><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /></span> : null}
      {failed ? <span className="absolute inset-0 flex items-center justify-center rounded-[8px] bg-[color-mix(in_srgb,var(--err,#e5484d)_55%,transparent)] text-[13px] font-bold text-white">!</span> : null}
      {onPrimary && <button type="button" aria-label="设为主参考" onClick={onPrimary} className="absolute -bottom-1 left-0 hidden rounded bg-[var(--bg-raised)] text-[9px] group-hover:block group-focus-within:block">设为主参考</button>}
      {onRemove && <button type="button" aria-label={removeLabel} onClick={onRemove}
        className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--bg-raised)] text-[var(--text-muted)] shadow ring-1 ring-[var(--border-strong)] transition hover:text-[var(--text)] group-hover:flex group-focus-within:flex">
        <X size={10} strokeWidth={2.6} />
      </button>}
    </span>
  );
}

function ImageModel({ pick, disabled, onPick }: { pick: ModelPick; disabled: boolean; onPick: (pick: ModelPick) => void }) {
  const { state } = useProviders();
  const ready = state?.catalog?.image?.some(m => m.ways.some(w => w.via === pick.via && w.model === pick.model && w.ready));
  const choices = state?.catalog?.image?.flatMap(m=>m.ways.filter(w=>w.ready).map(w=>({name:m.name,pick:{via:w.via,model:w.model}}))) ?? [];
  const key=(p:ModelPick)=>JSON.stringify([p.via,p.model]);
  const unique=choices.filter((c,i)=>choices.findIndex(v=>key(v.pick)===key(c.pick))===i);
  return <div className="min-w-0"><select aria-label="选择生图模型" disabled={disabled} value={key(pick)} onChange={e=>{const c=unique.find(c=>key(c.pick)===e.target.value);if(c)onPick(c.pick);}} className="max-w-full cursor-pointer rounded-lg bg-[var(--bg-field)] px-2 py-1.5 text-sm text-[var(--text)]">
    {!unique.some(c=>key(c.pick)===key(pick)) && <option value={key(pick)} disabled>{pick.model===SEEDREAM.model?'Seedream 5.5':pick.model}{state?'（未就绪）':''}</option>}
    {unique.map(c=><option key={key(c.pick)} value={key(c.pick)}>{c.name}</option>)}
  </select>{state && !ready && <button type="button" className="block py-1 text-xs text-[var(--accent)]" onClick={() => connectService(pick.via)}>所选服务尚未就绪，前往配置</button>}</div>;
}


function PackagingPreview({stage,picture,layers,artwork}:{stage:{w:number;h:number};picture:CoverPictureView;layers:PackagingLayer[];artwork?:CoverDesign['artwork']}) {
  return <svg viewBox={`0 0 ${stage.w} ${stage.h}`} className="h-full w-full" aria-label="原图包装预览">
    {picture && !picture.page && <image href={picture.url} x={picture.box?.x ?? 0} y={picture.box?.y ?? 0} width={picture.box?.w ?? stage.w} height={picture.box?.h ?? stage.h} preserveAspectRatio="xMidYMid slice" />}
    {artwork && <image href={artwork.url} x={artwork.box.x*stage.w} y={artwork.box.y*stage.h} width={artwork.box.w*stage.w} height={artwork.box.h*stage.h} preserveAspectRatio="xMidYMid meet"/>}
    {[...layers].reverse().map((l,i)=> l.kind === 'rect' ? <rect key={i} x={l.x*stage.w} y={l.y*stage.h} width={l.w*stage.w} height={l.h*stage.h} rx={l.radius*stage.w} fill={l.background}/> : <foreignObject key={i} x={l.x*stage.w} y={l.y*stage.h} width={l.w*stage.w} height={l.h*stage.h}><div style={{color:l.color,fontFamily:'Arial,"PingFang SC","Microsoft YaHei",sans-serif',fontSize:l.fontSize*stage.w,fontWeight:l.weight,lineHeight:1.12,textAlign:l.align,overflow:'hidden',height:'100%',whiteSpace:'pre-wrap',overflowWrap:'anywhere',WebkitTextStroke:`${l.stroke*stage.w}px ${l.strokeColor}`,paintOrder:'stroke fill'}}>{l.text}</div></foreignObject>)}
  </svg>;
}
