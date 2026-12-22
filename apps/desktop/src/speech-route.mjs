// Accept only a complete new edit. Never infer a destination from the author's name.
export const speechProfiles = {
  'zhugo-nongji-koubo': { name: '祝哥', style: 'assets/captions.vtt', packaging: 'groups' },
  'mago-nongji-koubo': { name: '马哥', style: 'assets/captions.vtt', packaging: 'groups' },
  'zhaojie-nongji-koubo': { name: '赵姐', style: 'captions.vtt', packaging: 'titles' },
};
export const limits = {
  fast: { maxRequests: 2, maxInput: 30000, maxOutput: 8000, checks: 1, repairs: 1, maxMs: 90000 },
  standard: { maxRequests: 3, maxInput: 60000, maxOutput: 20000, checks: 3, repairs: 1, maxMs: 180000 },
  detailed: { maxRequests: 5, maxInput: 150000, maxOutput: 40000, checks: 6, repairs: 2, maxMs: 300000 },
};

const skillPattern = /(?:skill\s*)?[“"'「]?(?:local-)?([\w-]+-koubo)[”"'」]?/gi;

// Routing and binding must agree. Keep digit boundaries before stripping spaces:
// "时间线01 02" is a list even if the conversation also has a timeline 102.
function timelineList(text) {
  const fragments = [];
  const remainder = text
    .normalize('NFKC')
    .replace(/(?<=\d)\s+(?=\d)/gu, '、')
    .replace(/\s+/gu, '')
    .replace(/[–—〜]/gu, '~')
    .replace(/时间线(\d+(?:[、,和与及到至~+/-](?:时间线)?\d+)*)/gu, (_, group) => {
      fragments.push(group);
      return '';
    });
  return { fragments, remainder };
}

export function speechRoute(meta, model, options) {
  const data = meta?.speech;
  if (options) model = options.find((o) => o.id === 'model')?.currentValue ?? model;
  if (
    !Object.hasOwn(limits, meta?.editMode) ||
    data?.folderBatch ||
    data?.hasReferences ||
    meta.handoff ||
    (meta.fixedTarget && !data?.fixedTimelineId)
  )
    return;
  try {
    if (JSON.stringify(JSON.parse(model)) !== '["deepseek-official","deepseek-flash"]') return;
  } catch {
    return;
  }
  const effort =
    options?.find((o) => o.id === 'reasoning_effort' || o.category === 'thought_level')?.currentValue ??
    meta.turn?.localAgent?.model?.match(/·\s*(High|Max|Low|Off)$/i)?.[1].toLowerCase();
  if (!['high', 'max', 'low', 'off'].includes(effort)) return;
  const request = String(data?.request ?? meta.prompt ?? '')
    .normalize('NFKC')
    .trim();
  const tags = [...request.matchAll(skillPattern)].map((m) => m[1]);
  const names = new Set([...(data?.skills ?? []), ...tags].map((s) => s.replace(/^local-/, '')));
  const [profile] = names;
  if (names.size !== 1 || !Object.hasOwn(speechProfiles, profile)) return;
  const text = request.replace(skillPattern, '').trim();
  // Only match explicit full edits. A negative, question, duration constraint, or
  // request to edit just one layer needs the conversational agent instead.
  const action = /剪辑|剪一?下|剪出|剪成|精剪|剪片|剪并包装|剪包装|做成片|制作成片|剪好|剪一剪/gu;
  if (!action.test(text)) return;
  const { fragments, remainder } = timelineList(text);
  const extra = remainder
    .replace(action, '')
    .replace(
      /帮我|麻烦|请|给我|将|把|为我|这个|这条|当前|本条|本次|这段|时间线|一条|视频|原片|素材|口播|成片|做|完成|开始|按照|按|使用|进行|完整|一起|分别|批量|统一|同时|自动|包装|一下|的|并且|并|和|及|与|[!\s,、。]/gu,
      ''
    );
  // Don't send a malformed list through a potentially expensive tool loop.
  // Keep questions and instructions with additional constraints on the regular path.
  if (fragments.length && extra && /^[\d:;|./+~&到至-]+$/u.test(extra))
    throw Error('未能确认时间线编号，请按“时间线01 02”或“时间线01、02”填写。本次未调用模型。');
  if (extra) return;
  const person = meta.projectTitle?.split(' / ')[1];
  const speakerHint = /^[\p{Script=Han}]{1,3}[哥姐]$/u.test(person ?? '') ? person : undefined;
  return {
    request,
    text,
    profile,
    effort,
    speakerHint,
    mode: meta.editMode,
    resumeOnly: data?.engineResume,
    fixed: !!meta.fixedTarget,
    fixedId: data?.fixedTimelineId,
  };
}

export function resolveSpeechTargets({ timelines, initial }, { text, fixed, fixedId }) {
  if (!timelines?.length) throw Error('本对话没有可用的时间线');
  if (fixed) {
    if ((fixedId && fixedId !== initial) || !timelines.some((t) => t.id === initial)) throw Error('指定的时间线已变更');
    return [initial];
  }
  const { fragments, remainder } = timelineList(text);
  if (
    /(?:所有|全部|其余|其他|这些|多条|两条|前面|后面|除了|除外|上一个|下一个|第\d+|[一二三四五六七八九十]号)|\d/.test(
      remainder
    ) ||
    (fragments.length ? /时间线/.test(remainder) : /时间线(?!$|[，,。]|进行|的|里|中|剪|做|包装)/.test(remainder))
  )
    throw Error('请明确写出本对话中的时间线编号');
  if (!fragments.length) {
    if (!timelines.some((t) => t.id === initial)) throw Error('当前时间线不可用');
    return [initial];
  }
  const ids = [];
  const add = (n) => {
    const rows = timelines.filter((t) => {
      const m = t.name
        ?.normalize('NFKC')
        .trim()
        .match(/^时间线\s*(\d+)$/);
      return m && Number(m[1]) === n;
    });
    if (!Number.isSafeInteger(n) || rows.length !== 1 || ids.includes(rows[0].id) || ids.length >= 24)
      throw Error('时间线编号不存在、重名、重复或超过 24 条');
    ids.push(rows[0].id);
  };
  for (const group of fragments) {
    for (const part of group.replaceAll('时间线', '').split(/[、,和与及+/]/)) {
      const [a, b = a, ...rest] = part.split(/[到至~-]/).map(Number);
      if (rest.length || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b < a || b - a >= 24)
        throw Error('请检查时间线范围');
      for (let i = a; i <= b; i++) add(i);
    }
  }
  return ids;
}
