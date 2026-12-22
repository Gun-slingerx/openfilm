import { cuePlain, cueEscape, groupRoles, readGroups, writeGroups, type Vtt, type VttCue } from '@openfilm/film/page';

export const templates: Record<string, string> = {
  model_number: '产品型号',
  number_emphasis: '数字强调',
  comparison: '左右对比',
  stack: '多行累积',
  title_subtitle: '主副标题',
  staircase: '阶梯错位',
  tag: '标签强调',
  keyword: '句中关键词',
  qa: '问答组合',
};
export type Part = {
  role: string;
  text: string;
  row: number;
  offset: number;
  font: string;
  color: string;
  size: number;
  motion: string;
  duration: number;
  dx?: number;
  dy?: number;
};
export type Group = {
  recall?: { text: string; index: number; sync?: boolean };
  id: string;
  preset: string;
  elements: Part[];
  x: number;
  y: number;
  align: string;
  rowGap: number;
  gap: number;
  indent: number;
  motion: string;
  duration: number;
  exit: number;
};
// Comparison labels belong to this speech, not to the reusable style.
export function groupStyle({ id, elements, recall, ...layout }: Group) {
  return { ...layout, elements: elements.map(({ text, offset, ...style }) => style) };
}
export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
export function groupOf(v: Vtt, c: VttCue): Group | undefined {
  return readGroups(v).get(c);
}
export function timing(g: Group, c: VttCue, i: number, n: number) {
  const min = g.elements[i - 1]?.offset ?? 0,
    max = g.elements[i + 1]?.offset ?? Math.round((c.end - c.start) * 1000 - 1) / 1000;
  return clamp(Math.round(n * 1000) / 1000, min, max);
}
export function replaceGroup(v: Vtt, c: VttCue, g: Group | null): Vtt {
  const next = {
    ...v,
    cues: v.cues.map((cue) => {
      if (cue !== c || !g) return cue;
      const plain = g.elements.map((e) => e.text).join('');
      return plain === cuePlain(c.text) ? c : { ...c, text: cueEscape(plain) };
    }),
  };
  if (!v.cues.includes(c) || (g && g.id !== c.id)) throw Error('请重新选择字幕');
  if (!g) writeGroups(next, [{ id: c.id, remove: true }], false);
  else
    writeGroups(
      next,
      [{ ...g, elements: g.elements.map(({ row, offset, ...e }) => ({ ...e, at: c.start + offset })) }],
      false
    );
  return next;
}
export function splitParts(text: string, preset: string) {
  const chars = Array.from(text);
  const m =
    preset === 'model_number'
      ? /^(.+?)(\d+)([-－][\da-zA-Z]+)?$/u.exec(text)
      : preset === 'number_emphasis'
      ? /^(\d+(?:\.\d+)?)(.+)$/u.exec(text)
      : null;
  if (m) return m.slice(1).filter(Boolean);
  const count = Math.min(groupRoles(preset).length, chars.length);
  return Array.from({ length: count }, (_, i) =>
    chars.slice(Math.round((i * chars.length) / count), Math.round(((i + 1) * chars.length) / count)).join('')
  );
}
export function convert(v: Vtt, c: VttCue, preset: string, parts: string[], prior?: Group): Vtt {
  const roles: string[] = groupRoles(preset);
  const same = prior?.elements.length === parts.length;
  const next = { ...v, cues: v.cues.map((a) => (a === c ? { ...c } : a)) };
  const elements = parts.map((text, i) => ({
    role: roles[i] ?? roles.at(-1),
    text,
    at: c.start + (same ? prior.elements[i]!.offset : ((c.end - c.start) * i) / parts.length),
  }));
  writeGroups(
    next,
    [{ id: c.id, preset, elements, ...(prior ? { x: prior.x, y: prior.y, align: prior.align } : {}) }],
    false
  );
  return next;
}
