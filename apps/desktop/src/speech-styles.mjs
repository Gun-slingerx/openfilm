// The model addresses source sentences. Everything sent to edit-plan uses the retained timeline.
import { cueEscape, cueNodes, readVtt } from 'openfilm/kernel/webvtt';

import {resolvePack, packCSS, packs} from 'openfilm/kernel/speech-packs';
const zhu = 'zhugo-nongji-koubo';
const ma = 'mago-nongji-koubo';
// File-specific trims in source seconds, gain and onset relative to the caption.
const effects = {
  [zhu]: {
    pop: ['soft-pop.mp3', 0.65, 0.16, [0, 0.14]],
    whoosh: ['soft-whoosh.mp3', 0.3, 0.1, [0, 0.38]],
  },
  [ma]: {
    pop: ['community-sound-bouncy-button-pop-6d88e6.mp3', 0.32, 0.14, [0, 0.48]],
    whoosh: ['community-sound-whoosh-short.m4a', 0.075, 0.1, [0.03, 0.18]],
  },
};
const sec = (n) => Math.round(n * 1000) / 1000;
function check(ok, message) {
  if (!ok) throw Error(message);
}
function clean(text) {
  return text
    .replace(/[，。！？、；“”‘’（）…—,!?;"'()]|(?<!\d)[.:：]|[.:：](?!\d)/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}
function corrected(raw, patch, id) {
  if (patch === undefined) return clean(raw);
  check(
    Array.isArray(patch) &&
      patch.length === 2 &&
      patch.every((s) => typeof s === 'string' && s.trim() && !/[\r\n<>]/.test(s)) &&
      raw.includes(patch[0]) &&
      patch[1].length <= patch[0].length + 4,
    'invalid correction ' + id
  );
  return clean(raw.replace(patch[0], () => patch[1]));
}
const units = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 128 ? 0.55 : 1), 0);
function wrap(text, key) {
  if (units(text) <= 12) return text;
  const at = key ? text.indexOf(key) : -1;
  let split,
    best = Infinity;
  for (let i = 1; i < text.length; ++i) {
    if (at >= 0 && i > at && i < at + key.length) continue;
    const left = text.slice(0, i),
      right = text.slice(i);
    if (
      weakFragment(left) ||
      weakFragment(right) ||
      /[\uD800-\uDBFF]$/.test(left) ||
      (/[a-zA-Z0-9./:：%％-]$/.test(left) &&
        /^(?:[a-zA-Z0-9./:：%％-]|马力|公斤|千克|毫米|厘米|吨|升|亩|元|万)/.test(right))
    )
      continue;
    const score = Math.max(units(left), units(right)) - (left.endsWith(' ') ? 1.5 : 0);
    if (score < best) {
      best = score;
      split = i;
    }
  }
  return split ? text.slice(0, split).trimEnd() + '\n' + text.slice(split).trimStart() : text;
}
function highlight(text, key, profile, danger) {
  const line = wrap(text, key);
  if (!key) return cueEscape(line);
  const name = profile === zhu ? 'key' : danger ? 'bs-key.bs-red' : 'bs-key';
  const start = line.indexOf(key);
  if (start < 0) return cueEscape(line);
  return (
    cueEscape(line.slice(0, start)) +
    '<c.' +
    name +
    '>' +
    cueEscape(key) +
    '</c>' +
    cueEscape(line.slice(start + key.length))
  );
}

// Use the same exact group boundaries as autoGroups. A missing boundary makes
// the entire entrance sentence-level, so the effect must also follow cue start.
function wordOffset({ text, sourceStart, sourceEnd, transcript }, pick) {
  if (!pick || !transcript || pick.preset === 'number_emphasis') return 0;
  const hits = transcript.filter((c) => c.start <= sourceStart + 0.001 && c.end >= sourceEnd - 0.001);
  if (hits.length !== 1) return 0;
  const [cue] = hits;
  const times = new Map([[0, cue.start]]);
  let plain = '';
  function visit(nodes) {
    for (const node of nodes) {
      if (node.children) visit(node.children);
      else {
        if (node.t != null && plain.length) times.set(plain.length, node.t);
        plain += node.text;
      }
    }
  }
  visit(cueNodes(cue.text));
  const position = plain.indexOf(text);
  if (
    position < 0 ||
    plain.lastIndexOf(text) !== position ||
    !times.has(position) ||
    Math.abs(times.get(position) - sourceStart) > 0.001
  )
    return 0;
  const focus = pick.focus ? text.indexOf(pick.focus) : pick.parts[0].length;
  if (focus === 0) return 0;
  const boundaries = pick.focus
    ? [focus, focus + pick.focus.length]
    : pick.parts.map((_, i) => pick.parts.slice(0, i + 1).join('').length);
  let previous = sourceStart;
  for (const boundary of boundaries) {
    if (boundary === text.length) continue;
    const time = times.get(position + boundary);
    if (!(time > previous && time < sourceEnd - 0.15)) return 0;
    previous = time;
  }
  return sec(times.get(position + focus) - sourceStart);
}

function resolveCuts({ sources, guards = [] }, decision) {
  const keep = [],
    rows = [],
    reviewed = [],
    zoom = [],
    cuts = [];
  const lastEnd = new Map();
  const transcripts = sources.map((s) => (s.vtt ? readVtt(s.vtt).cues : null));
  let duration = 0;
  check(Array.isArray(decision.keep) && decision.keep.length, 'keep required');
  const close = new Set(decision.zoom ?? []);
  for (const [index, lo, hi] of decision.keep) {
    const source = sources[index];
    check(
      Number.isInteger(index) &&
        source &&
        Number.isFinite(lo) &&
        Number.isFinite(hi) &&
        lo >= (lastEnd.get(index) ?? 0) &&
        hi <= source.duration + 0.001 &&
        sec(hi - lo) >= sec(Math.min(1.2, source.duration)),
      'invalid, overlapping or isolated source interval ' + JSON.stringify([index, lo, hi])
    );
    lastEnd.set(index, hi);
    const segment = keep.length;
    keep.push([source.id, lo, hi]);
    cuts.push(duration);
    const protectedZones = guards.filter(
      (g) =>
        g.clip === source.id &&
        g.start < hi &&
        g.end > lo &&
        g.reason !== 'quiet-review' &&
        !(g.lowMotion === true && ['silent-motion', 'sound'].includes(g.reason))
    );
    const before = rows.length;
    for (const [n, [a, b, raw]] of source.speech.entries()) {
      if (a >= hi || b <= lo) continue;
      const id = index + '.' + n;
      check(a >= lo - 0.001 && b <= hi + 0.001, 'cut crosses speech ' + id);
      const text = corrected(raw, decision.correct?.[id], id);
      if (!text) continue;
      const start = sec(duration + Math.max(a, lo) - lo);
      const end = sec(duration + Math.min(b, hi) - lo);
      const guarded = protectedZones.some((g) => g.start < b && g.end > a);
      rows.push({ id, start, end, text, guarded, sourceStart: a, sourceEnd: b, transcript: transcripts[index] });
    }
    const shot = rows.slice(before);
    if (
      zoom.at(-1)?.[0] !== segment - 1 &&
      !protectedZones.length &&
      shot.some((r) => close.has(r.id)) &&
      !shot.some((r) => /看这里|看这儿|铭牌|仪表|操作演示|听声音|异响|指给/.test(r.text))
    )
      zoom.push([segment, 1.12]);
    duration = sec(duration + hi - lo);
  }
  for (const g of guards) {
    let covered = g.start;
    for (const [id, lo, hi] of keep) if (id === g.clip && lo <= covered + 0.001) covered = Math.max(covered, hi);
    if (covered >= g.end - 0.001) continue;
    const reason = decision.reviewed?.[g.id];
    check(
      g.reason !== 'untranscribed' && typeof reason === 'string' && reason.trim(),
      'missing evidence for protected interval ' + g.id
    );
    reviewed.push({ id: g.id, reason });
  }
  check(rows.length, 'no retained speech');
  return { keep, rows, reviewed, duration, zoom, cuts };
}

function focusTerm(text, value) {
  const key = typeof value === 'string' ? clean(value) : '';
  return key &&
    key.length <= 12 &&
    !/[<>]/.test(key) &&
    text.includes(key) &&
    text.indexOf(key) === text.lastIndexOf(key) &&
    !/^(?:这个|那个|就是|选的是(?:一个)?|选的就是一个|然后|咱们|你像这个|一个|[的了啊呢呀吧]+)$/.test(key)
    ? key
    : '';
}
// If a split creates a line made only of connective or filler words, keep
// all of the speech on one cue and highlight the key inline instead.
function weakFragment(fragment) {
  const part = fragment.replace(/\s+/gu, '');
  if (!part || part.length > 8) return false;
  return /^(?:咱们|我们|你们|大家|这个|那个|这台|那台|这里|那里|现在|这边|就是|然后|那么|所以|还有|可以|一个|一下|咱|你|我|他|它|这|那|是|的|有|了|啊|呢|吧|嘛|呀|啦|呃|哎|就|也|又|还|都|在|和|与|为|把|给|来|去|看|说|要|能|到|让|再|对|上|下|用|得|着|比|才|而|或|那就)+$/u.test(
    part
  );
}
function groupPick(row, choice, i, byId, rows, compared) {
  const { text, start, end } = row;
  if (!choice || end - start < 0.65 || text.length > 24 || /[<>]/.test(text)) return;
  const pick = { cueIndex: i };
  if (['left', 'right', 'center'].includes(choice.side)) pick.side = choice.side;
  if (Number.isFinite(choice.y)) pick.y = Math.max(20, Math.min(72, choice.y));
  const key = focusTerm(text, choice.focus);
  if (key) {
    // Specific numeric layouts preserve the model and unit. A contrast needs
    // focus picks on both sides for the earlier value to be recalled.
    if (!choice.preset && !choice.compareWith && !compared.has(row.id)) {
      const model = /^([^\d]{1,8})(\d{3,5})([-－][a-zA-Z0-9]{1,7})$/u.exec(text);
      if (model && key.includes(model[2])) return { ...pick, preset: 'model_number', parts: model.slice(1) };
      const value = /^(\d+(?:\.\d+)?)(马力|公斤|千克|吨|公里|毫米|厘米|万元|元|亩|升|匹|%|％|转每分)$/u.exec(text);
      if (value && key.includes(value[1])) return { ...pick, preset: 'number_emphasis', parts: value.slice(1) };
    }
    const begin = text.indexOf(key);
    if (weakFragment(text.slice(0, begin)) || weakFragment(text.slice(begin + key.length))) return;
    pick.focus = key;
    if (choice.preset === 'tag') pick.preset = 'tag';
    const prior = byId.get(choice.compareWith);
    if (
      prior?.focus &&
      prior.focus !== key &&
      rows[prior.cueIndex].end <= start &&
      start - rows[prior.cueIndex].end <= 12
    )
      pick.compareWith = prior.cueIndex;
    return pick;
  }
  const { parts, preset } = choice;
  const limit = ['model_number', 'keyword', 'stack', 'staircase'].includes(preset)
    ? 3
    : ['tag', 'number_emphasis', 'comparison', 'title_subtitle', 'qa'].includes(preset)
    ? 2
    : 0;
  if (
    !Array.isArray(parts) ||
    parts.length < 2 ||
    parts.length > limit ||
    !parts.every((p) => typeof p === 'string' && clean(p))
  )
    return;
  // Preserve the actual separators after punctuation cleanup, never substitute generated text.
  let from = 0;
  const normalized = [];
  for (const part of parts) {
    const p = clean(part);
    const space = from && text[from] === ' ' ? ' ' : '';
    if (!text.startsWith(space + p, from)) return;
    normalized.push(space + p);
    from += space.length + p.length;
  }
  if (['tag', 'stack', 'staircase', 'qa', 'title_subtitle'].includes(preset) && normalized.some(weakFragment)) return;
  if (from === text.length) return { ...pick, preset, parts: normalized };
}

export function compileStyledSpeech(input, decision, style, profile) {
  const pack=resolvePack(input.pack);
  check(pack || profile === zhu || profile === ma, 'unsupported styled speech profile');
  const { keep, rows, reviewed, duration, zoom, cuts } = resolveCuts(input, decision);
  const { styles, regions } = readVtt(style);
  check(styles.length, 'missing caption style');
  if (!regions.some((r) => /^id:main$/m.test(r)))
    regions.push('id:main\nwidth:70%\nlines:2\nregionanchor:50%,100%\nviewportanchor:45%,76%');
  if (decision.picks?.some((p) => p.y <= 30) && !regions.some((r) => /^id:top$/m.test(r)))
    regions.push('id:top\nwidth:70%\nlines:2\nregionanchor:50%,100%\nviewportanchor:45%,22%');
  const css = pack?[packCSS(pack)]:styles.map((s) => s.replace(/::cue\(#zg-hero-example\)\s*\{[^}]*\}\n?/g, '').trim());
  const choices = new Map((decision.picks ?? []).map((p) => [p.id, p]));
  const compared = new Set([...choices.values()].map((p) => p.compareWith));
  const requested = decision.sounds == null ? null : new Map(decision.sounds);
  if (requested && !pack) for (const type of requested.values()) check(['pop', 'whoosh'].includes(type), 'unknown sound type');
  const groups = new Map(),
    sounds = [],
    captions = [],
    rules = [];
  let lastSound = -Infinity;
  for (const [i, row] of rows.entries()) {
    const { id, start, end, text, guarded } = row;
    const choice = choices.get(id);
    const pick = groupPick(row, choice, i, groups, rows, compared);
    const key = focusTerm(text, decision.focus?.[id]) || focusTerm(text, choice?.focus);
    const danger = /注意|千万|切记|危险|不要|不能|故障/.test(text);
    const top = choice?.y <= 30 && regions.some((r) => /^id:top$/m.test(r));
    if (pick && pack && packs[pack.motion][3].includes(choice.motion)) pick.motion=choice.motion;
    if (pick) groups.set(id, pick);
    const line = pick ? cueEscape(text) : highlight(text, key, pack?zhu:profile, danger);
    captions.push([start, end, line, top ? 'region:top' : 'region:main']);
    const active = !!pick || !!key;
    if (!pick) {
      const width =
        Math.max(
          ...line
            .replace(/<[^>]*>/g, '')
            .split('\n')
            .map(units)
        ) +
        units(key) * 0.38;
      const size = Math.floor((65 / width) * 100) / 100;
      const params = [];
      if (width > 12) params.push('--size: ' + size + 'cqmin;');
      if (!pack && active && end - start >= 0.5) {
        const motion = profile === ma ? (danger ? 'bs-hero' : 'bs-pop') : 'ref-slide';
        const enter = profile === ma ? (danger ? 0.24 : 0.18) : 0.22;
        params.push('--in: ' + motion + '; --in-time: ' + enter + 's;');
      }
      if (params.length) rules.push('::cue(#c' + (i + 1) + ') { ' + params.join(' ') + ' }');
    }
    if (pack) {
      if (!active || guarded || /听声音|异响|听一下|听听/.test(text)) continue;
      const gap = { low: 10, normal: 5, high: 3 }[pack.density];
      const index = requested?.get(id);
      if (requested && !Number.isInteger(index)) continue;
      const selected = input.pool?.[index] ?? (!requested ? input.pool?.[sounds.length % input.pool.length] : null);
      const offset = sec(0.06 + wordOffset(row, pick));
      if (start + offset - lastSound < gap) continue;
      if (
        selected &&
        start + offset + selected.duration <= end &&
        (selected.key !== sounds.at(-1)?.[1] || input.pool.length === 1)
      ) {
        sounds.push([i, selected.key, 0.14, offset]);
      } else if (!input.pool?.length) {
        const fallback = effects[profile]?.pop;
        if (!fallback || !input.sounds.includes(fallback[0]) || start + offset + fallback[3][1] > end) continue;
        sounds.push([i, fallback[0], 0.22, offset, fallback[3]]);
      } else continue;
      lastSound = start + offset;
      continue;
    }
    const type = requested
      ? requested.get(id)
      : pick && groups.size === 1 && profile === zhu
      ? 'whoosh'
      : pick || (key && (danger || /\d/.test(key)))
      ? 'pop'
      : undefined;
    if (!type || !active || guarded || /听声音|异响|听一下|听听/.test(text)) continue;
    const [file, gain, delay, time] = effects[profile][type];
    const offset = sec(delay + (type === 'pop' ? wordOffset(row, pick) : 0));
    const at = sec(start + offset);
    if (!input.sounds.includes(file) || at - lastSound < 1 || sec(at + time[1] - time[0]) > end) continue;
    sounds.push([i, file, profile === ma && type === 'pop' && (pick || danger) ? 0.5 : gain, offset, time.slice()]);
    lastSound = at;
  }
  if (rules.length) css.push(rules.join('\n'));
  const picks = [...groups.values()];
  const points = new Set();
  for (const { cueIndex } of picks) {
    const row = rows[cueIndex];
    points.add(sec(Math.min(row.end - 0.08, row.start + wordOffset(row, groups.get(row.id)) + 0.4)));
  }
  for (const [segment] of zoom) points.add(sec(cuts[segment] + 0.25));
  for (const [i, , , offset] of sounds) if (!groups.has(rows[i].id)) points.add(sec(rows[i].start + offset));
  if (points.size < 6) for (const row of rows) points.add(sec((row.start + row.end) / 2));
  const checks = [...points].filter((t) => t >= 0 && t < duration).sort((a, b) => a - b);
  return {
    cueIds: rows.map(row => row.id),
    titles: [],
    reviewed,
    sounds,
    duration,
    checks:
      checks.length <= 6
        ? checks
        : Array.from({ length: 6 }, (_, i) => checks[Math.round((i * (checks.length - 1)) / 5)]),
    recipe: { keep, captions, profile:pack?"speech":profile, picks,...(pack?{pack}:{}), styles: css, regions, ...(zoom.length ? { zoom } : {}) },
  };
}
