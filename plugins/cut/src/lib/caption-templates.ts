import {
  cueNodes,
  cuePlain,
  groupRoles,
  readGroups,
  writeGroups,
  type VttCue,
} from "@openfilm/film/page";
import { splitParts, templates, type Group } from "./caption-group-edit.ts";

export type CaptionTemplate = {
  id: string;
  name: string;
  preset: string;
  sample: string[];
  skin: number;
  search: string;
};
const catalog: [string, string, string, string][] = [
  [
    "model_number",
    "新款的|2204|-6W",
    "机械金|极光型号|赤色引擎",
    "产品 农机 型号 机械",
  ],
  [
    "number_emphasis",
    "220|马力",
    "数字重击|冰蓝参数|热力数据",
    "动力 价格 里程 参数 重量",
  ],
  ["comparison", "新款|老款", "新旧对照|冷暖双栏|双向对决", "对比 选购 区别"],
  ["stack", "省油|省时|省心", "卖点叠加|清单速览|层层亮相", "多行 并列 列表"],
  [
    "staircase",
    "看外观|试动力|比价格",
    "步骤递进|轻盈阶梯|节奏错位",
    "教程 顺序 步骤",
  ],
  [
    "title_subtitle",
    "驾驶室|全新升级",
    "金色主张|清透标题|焦点快讯",
    "标题 说明 升级",
  ],
  ["tag", "注意|操作安全", "重要提醒|实用贴士|醒目警示", "重点 提示 安全 标签"],
  ["qa", "怎么选？|看需求", "一问一答|悬念揭晓|直击答案", "问题 回答 互动"],
  [
    "keyword",
    "老款|经济实惠|的",
    "浅金重点|蓝调亮词|高能强调",
    "口播 卖点 关键词 优势",
  ],
];
export const captionTemplates: CaptionTemplate[] = catalog.flatMap(
  ([preset, sample, names, tags]) =>
    names.split("|").map((name, skin) => ({
      id: preset + "-" + skin,
      name,
      skin,
      preset,
      sample: sample.split("|"),
      search: [
        name,
        templates[preset],
        tags,
        sample.replaceAll("|", ""),
        preset,
      ]
        .join(" ")
        .toLowerCase(),
    }))
);

export function partsFor(t: CaptionTemplate, cue?: VttCue, prior?: Group) {
  if (!cue) return t.sample;
  const text = cuePlain(cue.text);
  if (prior?.preset === t.preset) return prior.elements.map((e) => e.text);
  const example = catalog.find((row) => row[0] === t.preset)![1].split("|");
  if (example.join("") === text) return example;
  const divider =
    t.preset === "qa"
      ? /[？?]/
      : t.preset === "comparison"
      ? /[和与]/
      : t.preset === "title_subtitle"
      ? /[：:，,\n]/
      : null;
  const pos = divider ? text.search(divider) : -1;
  if (pos > 0 && pos < text.length - 1) {
    const cut = pos + Number(t.preset !== "comparison");
    return [text.slice(0, cut), text.slice(cut)];
  }
  if (["stack", "staircase"].includes(t.preset)) {
    const list = text.split(/(?<=[、，,\n])/u).filter(Boolean);
    if (list.length >= 2 && list.length <= 6) return list;
  }
  return splitParts(text, t.preset);
}

function wordOffsets(cue: VttCue, parts: string[]) {
  const times = new Map<number, number>();
  let n = 0;
  function walk(nodes: ReturnType<typeof cueNodes>) {
    for (const node of nodes) {
      if (node.type !== "text") {
        walk(node.children);
        continue;
      }
      if (node.t != null) times.set(n, node.t - cue.start);
      n += node.text.length;
    }
  }
  walk(cueNodes(cue.text));
  n = 0;
  const offsets = parts.map((p, i) => {
    const at = i ? times.get(n) ?? NaN : 0;
    n += p.length;
    return at;
  });
  return offsets.every(
    (x, i) =>
      Number.isFinite(x) &&
      x < cue.end - cue.start &&
      (!i || x > offsets[i - 1]!)
  )
    ? offsets
    : null;
}

export function templateDraft(
  t: CaptionTemplate,
  cue?: VttCue,
  prior?: Group,
  parts = partsFor(t, cue, prior)
) {
  const c = cue ?? {
    id: "sample",
    start: 0,
    end: 2.6,
    text: t.sample.join(""),
    settings: "",
  };
  const roles = groupRoles(t.preset);
  const repeat = ["stack", "staircase"].includes(t.preset);
  if (
    !c.id ||
    parts.length < (t.preset === "keyword" ? 1 : 2) ||
    parts.length > (repeat ? 6 : roles.length) ||
    parts.some((p) => !p.trim()) ||
    parts.join("") !== cuePlain(c.text)
  )
    return null;
  const same =
    prior?.elements.length === parts.length &&
    prior.elements.every((e, i) => e.text === parts[i]);
  const offsets = !cue
    ? parts.map((_, i) => i * 0.42)
    : same
    ? prior!.elements.map((e) => e.offset)
    : wordOffsets(c, parts);
  const { skin, preset } = t;
  const accent = ["#ffe187", "#79efff", "#ff886d"][skin];
  const sheet = { notes: [], styles: [], regions: [], cues: [{ ...c }] };
  // AI may emphasize the second line or a keyword at either edge of a sentence.
  const focus =
    same &&
    prior?.preset === preset &&
    ["keyword", "title_subtitle", "tag"].includes(preset)
      ? prior.elements.findIndex(
          (e) => e.size === Math.max(...prior.elements.map((part) => part.size))
        )
      : -1;
  const elements = parts.map((text, i) => {
    const role = roles[Math.min(i, roles.length - 1)]!;
    const hot =
      focus >= 0
        ? i === focus
        : parts.length === 1 ||
          ["number", "title", "answer", "tag", "focus", "right"].includes(
            role
          ) ||
          (repeat && i === parts.length - 1) ||
          role === "suffix";
    const motion =
      skin === 0
        ? hot
          ? "pop"
          : "up"
        : skin === 1
        ? "fade"
        : i % 2
        ? "right"
        : "left";
    return {
      text,
      role,
      at: c.start + (offsets?.[i] ?? 0),
      motion: offsets ? motion : "none",
      duration: [0.2, 0.32, 0.15][skin],
      color:
        hot && !(role === "number" && preset === "model_number" && skin === 0)
          ? accent
          : "#ffffff",
      font: hot ? "heavy" : skin === 0 ? "song" : "sans",
      ...(focus >= 0 || parts.length === 1 ? { size: hot ? 104 : 56 } : {}),
      ...(skin === 2 && hot ? { size: role === "number" ? 156 : 106 } : {}),
      ...(skin === 1 && !hot ? { size: 64 } : {}),
    };
  });
  try {
    writeGroups(
      sheet,
      [
        {
          cueIndex: 0,
          preset,
          elements,
          x: prior?.x ?? 50,
          y: prior?.y ?? 70,
          align: prior?.align ?? "center",
          ...(same && prior?.recall ? { recall: prior.recall } : {}),
          gap: preset === "comparison" ? 64 : preset === "tag" ? 25 : 6,
          rowGap: [16, 28, 8][skin],
          exit: [0.12, 0.25, 0.08][skin],
          motion: offsets ? "none" : ["up", "fade", "pop"][skin],
          duration: [0.2, 0.32, 0.15][skin],
        },
      ],
      true
    );
    const group = readGroups(sheet).get(sheet.cues[0]!) as Group | undefined;
    return group
      ? {
          group,
          timing: !cue
            ? "示例动画"
            : same
            ? "保留原入场时间"
            : offsets
            ? "词级同步"
            : "整组入场",
        }
      : null;
  } catch {
    return null;
  }
}
