// One searchable WebVTT cue. The note stores the resolved layout, never a live template reference.
import { cuePlain } from './webvtt.mjs';

const prefix = 'NOTE cutflow-group-v1 ';
const white = '#ffffff',
  yellow = '#fff1ae';
const slot = (role, row, size, motion, color = white, font = 'heavy') => ({
  role,
  row,
  size,
  motion,
  color,
  font,
});
const presets = {
  keyword: [slot('lead', 0, 56, 'up', white, 'song'), slot('focus', 0, 104, 'pop', yellow), slot('tail', 0, 56, 'up', white, 'song')],
  model_number: [
    slot('label', 0, 60, 'left', white, 'song'),
    slot('number', 1, 130, 'pop'),
    slot('suffix', 1, 104, 'right', yellow),
  ],
  number_emphasis: [slot('number', 0, 142, 'pop', yellow), slot('unit', 0, 76, 'up')],
  comparison: [slot('left', 0, 86, 'left'), slot('right', 0, 86, 'right', yellow)],
  stack: [slot('line', 0, 72, 'up'), slot('line', 1, 72, 'up'), slot('line', 2, 72, 'up', yellow)],
  title_subtitle: [slot('title', 0, 104, 'pop', yellow), slot('subtitle', 1, 58, 'up', white, 'song')],
  staircase: [slot('step', 0, 68, 'left'), slot('step', 1, 82, 'left'), slot('step', 2, 96, 'left', yellow)],
  tag: [slot('tag', 0, 56, 'pop', yellow), slot('text', 0, 78, 'right')],
  qa: [slot('question', 0, 68, 'left', white, 'song'), slot('answer', 1, 90, 'right', yellow)],
};
export function groupRoles(name) {
  return presets[name]?.map(slot => slot.role) ?? [];
}
export const groupPresets = Object.entries(presets)
  .map(([id, slots]) => id + '(' + slots.map((s) => s.role).join(',') + ')')
  .join(', ');
function check(ok) {
  if (!ok) throw Error('Invalid caption group field, text, role or timing');
}
function fields(obj, allowed) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every((k) => allowed.includes(k)));
}
function range(v, min, max) {
  check(Number.isFinite(v) && v >= min && v <= max);
}
const motions = ['none', 'pop', 'left', 'right', 'up', 'fade'];
const layout = ['recall', 'x', 'y', 'align', 'rowGap', 'gap', 'indent', 'motion', 'duration', 'exit'];
const style = ['dx', 'dy', 'role', 'text', 'size', 'color', 'font', 'motion', 'duration'];
const ms = (n) => Math.round(n * 1000) / 1000;

function validate(g, cue) {
  fields(g, ['id', 'preset', 'elements', ...layout]);
  check(g.id && g.id === cue.id && typeof g.preset === 'string');
  range(g.x, 8, 92);
  range(g.y, 8, 92);
  range(g.rowGap, 0, 80);
  range(g.gap, 0, 120);
  range(g.indent, 0, 150);
  check(['left', 'center', 'right'].includes(g.align) && motions.includes(g.motion));
  range(g.duration, 0, 1);
  range(g.exit, 0, 1);
  check(Array.isArray(g.elements) && g.elements.length >= (g.preset === 'keyword' ? 1 : 2) && g.elements.length <= 6);
  if (g.recall !== undefined) {
    fields(g.recall, ['text', 'index', 'sync']);
    check(g.recall.sync === undefined || typeof g.recall.sync === 'boolean');
    check(typeof g.recall.text === 'string' && g.recall.text.trim() && g.recall.text.length <= 12 && !/[<>\r\n]/.test(g.recall.text));
    check(Number.isInteger(g.recall.index) && !!g.elements[g.recall.index]);
  }
  let last = 0;
  for (const e of g.elements) {
    fields(e, [...style, 'offset', 'row']);
    check(typeof e.text === 'string' && e.text.trim() && e.text.length <= 120 && !/[\r<>]/.test(e.text) && !/\n\s*\n/.test(e.text));
    check(typeof e.role === 'string' && /^[a-z]{1,16}$/.test(e.role));
    check(Number.isInteger(e.row) && e.row >= 0 && e.row <= 5);
    range(e.offset, last, ms(cue.end) - ms(cue.start) + 1e-7);
    check(ms(e.offset + cue.start) < ms(cue.end));
    last = e.offset;
    range(e.dx ?? 0, -360, 360);
    range(e.dy ?? 0, -360, 360);
    range(e.size, 24, 180);
    range(e.duration, 0, 1);
    check(['heavy', 'song', 'sans'].includes(e.font) && motions.includes(e.motion));
    check(typeof e.color === 'string' && /^#[\da-f]{6}$/i.test(e.color));
  }
  check(g.elements.map((e) => e.text).join('') === cuePlain(cue.text));
  return g;
}

function resolve(group, cue) {
  fields(group, ['cueIndex', 'id', 'preset', 'elements', ...layout]);
  const { cueIndex, id, preset, elements, ...options } = group;
  check(typeof preset === 'string' && Object.hasOwn(presets, preset) && Array.isArray(elements));
  const slots = presets[preset],
    repeat = ['stack', 'staircase'].includes(preset);
  check(elements.length <= (repeat ? 6 : slots.length));
  const parts = elements.map((item, i) => {
    fields(item, [...style, 'at']);
    const base = slots[Math.min(i, slots.length - 1)];
    const { at, ...overrides } = item;
    // WebVTT parses 02.280 as 2.2800000000000002. Compare at file precision.
    const field = 'elements[' + i + '].';
    if (!Number.isFinite(at) || ms(at) < ms(cue.start) || ms(at) >= ms(cue.end))
      throw Error(JSON.stringify({ cueId: cue.id, field: field + 'at', expected: [ms(cue.start), ms(cue.end)], endExclusive: true, actual: at ?? null }));
    if (item.role !== base.role)
      throw Error(JSON.stringify({ cueId: cue.id, field: field + 'role', expected: base.role, actual: item.role ?? null }));
    return {
      ...base,
      row: repeat ? i : base.row,
      duration: 0.18,
      ...overrides,
      offset: ms(at - cue.start),
    };
  });
  return validate(
    {
      id: cue.id,
      preset,
      x: 12,
      y: 68,
      align: 'left',
      rowGap: 16,
      gap: preset === 'comparison' ? 64 : preset === 'tag' ? 24 : 6,
      indent: preset === 'staircase' ? 56 : 0,
      motion: 'none',
      duration: 0.18,
      exit: 0,
      ...options,
      elements: parts,
    },
    cue
  );
}

function indexCues(vtt) {
  const ids = new Map();
  for (const c of vtt.cues) ids.set(c.id, ids.has(c.id) ? null : c);
  return ids;
}

// A damaged, stale or ambiguous note must never hide speech or break playback.
export function readGroups(vtt) {
  const groups = new Map(),
    ids = indexCues(vtt);
  for (const note of vtt.notes) {
    if (!note.startsWith(prefix)) continue;
    try {
      const g = JSON.parse(note.slice(prefix.length)),
        c = ids.get(g.id);
      if (c) groups.set(c, validate(g, c));
    } catch {
      /* fall back to regular cue */
    }
  }
  return groups;
}

// Transfers use the resolved layout, including manually adjusted rows and relative times.
// Reapplying a preset here would silently replace the user's choices with today's defaults.
export function transferGroups(vtt, removed, incoming) {
  if (!removed.size && !incoming.size) return vtt;
  const notes = vtt.notes.filter(note => {
    if (!note.startsWith(prefix)) return true;
    try {
      const { id } = JSON.parse(note.slice(prefix.length));
      return !removed.has(id) && !incoming.has(id);
    } catch {
      return true; // unrelated malformed notes are not ours to repair
    }
  });
  if (incoming.size) {
    const ids = indexCues(vtt);
    for (const [id, group] of incoming) {
      const resolved = validate({ ...group, id }, ids.get(id));
      notes.push(prefix + JSON.stringify(resolved));
    }
  }
  return { ...vtt, notes };
}

export function writeGroups(vtt, specs, replace) {
  check(Array.isArray(specs));
  const ids = indexCues(vtt),
    touched = new Set(),
    added = [];
  for (const spec of specs) {
    check(Number.isInteger(spec?.cueIndex) || (typeof spec?.id === 'string' && spec.id.length));
    const c = Number.isInteger(spec?.cueIndex) ? vtt.cues[spec.cueIndex] : ids.get(spec?.id);
    check(c && !touched.has(c) && (spec.id === undefined) !== (spec.cueIndex === undefined));
    if (!c.id) {
      let i = 1;
      while (ids.has('group-' + i)) i++;
      c.id = 'group-' + i;
      ids.set(c.id, c);
    }
    check(ids.get(c.id) === c);
    touched.add(c);
    if (!replace && spec.remove === true) fields(spec, ['cueIndex', 'id', 'remove']);
    else added.push(prefix + JSON.stringify(resolve(spec, c)));
  }
  vtt.notes = vtt.notes
    .filter((note) => {
      if (!note.startsWith(prefix)) return true;
      if (replace) return false;
      const g = JSON.parse(note.slice(prefix.length)),
        c = ids.get(g.id);
      if (touched.has(c)) return false;
      if (c) validate(g, c);
      return true;
    })
    .concat(added);
}

const fonts = {
  song: '"Songti SC", SimSun, serif',
  heavy: '"Arial Black", "PingFang SC", sans-serif',
  sans: '"PingFang SC", sans-serif',
};
function span(parent, css) {
  const el = document.createElement('span');
  el.style.cssText = css;
  parent.append(el);
  return el;
}

// Measure final glyph runs once, including the parts that are still invisible.
// Stage zoom is external to layout. All dimensions below are local CSS pixels.
export function mountGroup(layer, g) {
  const box = document.createElement('div');
  box.className = 'cue';
  layer.append(box);
  const body = span(box, 'all:initial;display:flex;flex-direction:column;width:max-content;');
  body.className = 'cue-text';
  body.dataset.cueId = g.id;
  body.style.alignItems = {
    left: 'flex-start',
    center: 'center',
    right: 'flex-end',
  }[g.align];
  body.style.gap = g.rowGap + 'px';
  const rows = new Map();
  let recall;
  const parts = g.elements.map((e, index) => {
    if (!rows.has(e.row)) {
      const row = span(body, 'display:flex;align-items:baseline;white-space:pre;');
      row.style.gap = g.gap + 'px';
      row.style.paddingLeft = g.indent * e.row + 'px';
      rows.set(e.row, row);
    }
    // The earlier term is a frozen visual label, never a second spoken cue.
    if (g.recall?.index === index) {
      recall = span(rows.get(e.row), 'display:block;color:white;text-shadow:0 3px 6px #000;');
      recall.dataset.recall = '';
      recall.style.font = '700 ' + Math.min(78, e.size) + 'px/1.06 ' + fonts.song;
      recall.textContent = g.recall.text + '  / ';
    }
    const part = span(rows.get(e.row), 'display:block;text-shadow:0 3px 0 #43261f,0 5px 7px #0009;');
    if (e.text.includes('\n')) part.style.whiteSpace = 'nowrap';
    part.textContent = e.text;
    part.dataset.role = e.role;
    part.style.font = (e.font === 'heavy' ? 900 : 700) + ' ' + e.size + 'px/1.06 ' + fonts[e.font];
    part.style.color = e.color;
    if (e.dx || e.dy) part.style.translate = (e.dx ?? 0) + 'px ' + (e.dy ?? 0) + 'px';
    return part;
  });
  const w = layer.clientWidth,
    h = layer.clientHeight;
  const scale = Math.min(w / 1080, (w * 0.8) / body.offsetWidth, (h * 0.8) / body.offsetHeight);
  const width = body.offsetWidth * scale,
    height = body.offsetHeight * scale;
  const x = (w * g.x) / 100 - width * { left: 0, center: 0.5, right: 1 }[g.align];
  const y = (h * g.y) / 100 - height / 2;
  Object.assign(box.style, {
    left: Math.max(w * 0.08, Math.min(x, w * 0.92 - width)) + 'px',
    top: Math.max(h * 0.08, Math.min(y, h * 0.92 - height)) + 'px',
    transformOrigin: 'top left',
    transform: 'scale(' + scale + ')',
  });
  // Manual offsets are in design units and may extend beyond the original flex rows.
  box.dataset.groupScale = String(scale);
  if (scale && g.elements.some(e => e.dx || e.dy)) {
    const layerRect = layer.getBoundingClientRect();
    const unit = layerRect.width / w * scale;
    if (unit) parts.forEach((part,i) => {
      const r = part.getBoundingClientRect(), e = g.elements[i];
      const dx = Math.max(layerRect.left + layerRect.width*.08 - r.left, Math.min(0, layerRect.right - layerRect.width*.08 - r.right));
      const dy = Math.max(layerRect.top + layerRect.height*.08 - r.top, Math.min(0, layerRect.bottom - layerRect.height*.08 - r.bottom));
      part.style.translate = ((e.dx ?? 0)+dx/unit)+'px '+((e.dy ?? 0)+dy/unit)+'px';
    });
  }
  return {
    box,
    draw(time, remaining) {
      animate(body, g, time, g.exit ? Math.min(1, remaining / g.exit) : 1);
      if (recall) {
        // Follow the current word even after retiming. Older groups retain their original entrance.
        const offset = g.recall.sync ? g.elements[g.recall.index].offset : 0;
        animate(recall, { motion: 'fade', duration: 0.12 }, time - offset, 1);
      }
      parts.forEach((part, i) => animate(part, g.elements[i], time - g.elements[i].offset, 1));
    },
  };
}
function animate(el, settings, time, alpha) {
  const p = time < 0 ? 0 : settings.motion === 'none' || !settings.duration ? 1 : Math.min(1, time / settings.duration);
  const d = (1 - p) ** 3;
  el.style.opacity = String(alpha * Math.min(1, p * 3));
  el.style.transform =
    {
      left: 'translateX(' + -22 * d + 'px)',
      right: 'translateX(' + 22 * d + 'px)',
      up: 'translateY(' + 16 * d + 'px)',
      pop: 'scale(' + (1 - 0.3 * d + 0.055 * Math.sin(Math.PI * p)) + ')',
    }[settings.motion] ?? 'none';
}
