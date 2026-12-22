import { readVtt, cueNodes } from 'openfilm/kernel/webvtt';

const ms = (seconds) => Math.round(seconds * 1000) / 1000;
const length = (text) => text.replace(/[\s\p{P}]/gu, '').length;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

// Match the analysis exactly. Stale sidecars, missing word times and bad clocks
// leave the original cue intact, never estimate a split by character count.
function wordsOf(cue, raw) {
  const words = [];
  function visit(nodes) {
    for (const node of nodes) {
      if (node.children) {
        visit(node.children);
        continue;
      }
      const t = node.t ?? cue.start;
      if (words.at(-1)?.t === t) words.at(-1).text += node.text;
      else words.push({ t, text: node.text });
    }
  }
  visit(cueNodes(cue.text));
  if (
    words.length < 2 ||
    words.map((w) => w.text).join('') !== raw ||
    words.some(({ t }, i) => t < cue.start || t >= cue.end || (i && t <= words[i - 1].t))
  )
    return null;
  return words;
}

// Some recognizers append the start of a new thought in the last few frames.
// Only suppress the subtitle fragment with word timing evidence. Never cut audio.
export function clippedEnding(source) {
  const last = source.speech.at(-1);
  if (!source.vtt || !last || Math.abs(source.duration - last[1]) > 0.05) return;
  const tail = last[2].match(/[，,。！!？?](?:咱们|我们|大家|然后|接下来|那就)(?:一起|来|再|就|再来|接着)[。…，,]*$/u);
  if (!tail || !tail.index) return;
  const cue = readVtt(source.vtt).cues.at(-1);
  if (!cue || cue.end !== last[1]) return;
  const words = wordsOf(cue, last[2]);
  if (!words) return;
  const end = words.findIndex((w) => source.duration - w.t < 0.25);
  if (
    end < 1 ||
    words
      .slice(end)
      .map((w) => w.text)
      .join('') !== tail[0].slice(1)
  )
    return;
  return last[2].slice(0, tail.index);
}

function canBreak(left, right) {
  if (!left || !right || /^[，。！？：、,.?!;；]/.test(right)) return false;
  // Keep decimal prices, ratios, model numbers and their units together.
  if (/[\dA-Za-z][-./:~]?$/u.test(left) && /^[-./:~]?[\dA-Za-z]/u.test(right)) return false;
  left = left.trimEnd();
  right = right.trimStart();
  if (
    /[\d零一二三四五六七八九十百千万亿两]$/u.test(left) &&
    /^(?:[零一二三四五六七八九十百千万亿两年月日时分秒元块角毛斤吨升米度倍成台辆款个件套%％℃°]|小时|公里|公斤|毫升|千克|平方|公顷|公分|厘米|毫米|马力|千瓦|千米|(?:km|kg|ml|kw|cm|mm|l|m|s)\b)/iu.test(
      right
    )
  )
    return false;
  return !/[的第每把在从到和与或对及将是了比照]$/u.test(left) && !/^[的地得了吧呢吗啊呀嘛]/u.test(right);
}

// A word timestamp is a start, not an end. Only shorten a trailing hold if a
// measured quiet interval reaches the end of this screen. Protect the last word.
function spokenEnd(last, stop, quiet) {
  const minEnd = last.t + Math.min(0.8, 0.12 + 0.18 * length(last.text));
  const gap = quiet.find(([a, b]) => a <= stop && b >= stop - 0.3 && b > last.t && a >= last.t - 0.05);
  if (!gap) return stop;
  return Math.min(stop, ms(Math.max(minEnd, gap[0] + 0.1)));
}

// Drop hesitations from display only. Keep quoted characters and lexical
// uses (e.g. 呃逆), and advance only to a known word timestamp.
function display([start, end, raw], words) {
  if (!raw.includes('呃')) return [[start, end, raw]];
  const prefix = raw.match(/^\s*(?:呃(?![逆气])[，、,…\s]*)+/u)?.[0] ?? '';
  const text = raw.slice(prefix.length).replace(/(?<![打饱止“‘「『"'])呃(?![逆气])[，、,…]*/gu, '');
  if (!length(text)) return [];
  if (prefix && words) {
    let offset = 0;
    for (const word of words) {
      offset += word.text.length;
      if (offset > prefix.length) {
        start = word.t;
        break;
      }
    }
  }
  return [[start, end, text]];
}

function screens([start, end, raw], words, quiet) {
  const boundaries = new Set(Array.from(segmenter.segment(raw), (s) => s.index));
  const pieces = [];
  let first = 0;
  const stop = Math.min(end, Math.max(ms(start + 0.72), spokenEnd(words.at(-1), end, quiet)));
  while (first < words.length) {
    const a = first ? words[first].t : start;
    const line = words
      .slice(first)
      .map((w) => w.text)
      .join('');
    let best = 0,
      split = words.length,
      finish = stop;
    let left = '';
    for (let i = first + 1; i < words.length; i++) {
      left += words[i - 1].text;
      const right = line.slice(left.length);
      const b = words[i].t;
      // A brief introduction can be read as a unit before a longer claim.
      const lead =
        length(left) <= 8 &&
        /(?:知道|了解|听说|注意|记得|发现|看到|看看|想想|看一下|比如说|举个例子|说到这里|接下来)[，,、]?$/u.test(left);
      const minimum = lead ? Math.max(0.55, length(left) * 0.12) : 0.72;
      if (stop - b < 0.72 || ms(b - a) < minimum) continue;
      const punctuation = /[，。！？：、,.?!;；]\s*$/u.test(left);
      const tail = spokenEnd(words[i - 1], b, quiet);
      const pause = b - tail >= 0.65;
      if (!punctuation && !pause && length(line) <= 12 && stop - a < 3.5) continue;
      if (length(left) < 3 || length(right) < 3 || ms(tail - a) < minimum || !canBreak(left, right)) continue;
      if (!punctuation && !boundaries.has(raw.length - right.length)) continue;
      // Prefer a balanced pair for ordinary sentences. Longer cues can yield
      // more screens, with a fresh decision on the remaining timed words.
      const target = Math.min(9, length(line) / 2);
      const natural = /^(?:但|而|也|所以|因为|然后|如果|就|每|可以|已经|还有|或者|就是|呃|那|这)/u.test(right);
      const hold = Math.min(1, Math.max(0, b - words[i - 1].t - 0.18 * length(words[i - 1].text)));
      const score =
        5 +
        (lead ? 7 : 0) +
        (punctuation ? 6 : 0) +
        (pause ? 7 : 0) +
        (natural ? 2 : 0) +
        hold * 2 -
        Math.abs(length(left) - target) * 0.7 -
        Math.abs(tail - a - Math.min(2, (stop - a) / 2));
      if (score > best) {
        best = score;
        split = i;
        finish = tail;
      }
    }
    const part = words.slice(first, split);
    pieces.push({ row: [a, finish, part.map((w) => w.text).join('')], words: part });
    first = split;
  }
  return pieces;
}

/** Suggest removable silence only. The editor still decides whether to keep it. */
export function timedSpeech(speech, vttText, silent, duration) {
  const cues = new Map(readVtt(vttText ?? '').cues.map((c) => [c.start, c]));
  const quiet = (silent ?? []).filter(
    ([a, b]) => Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b <= duration && b > a
  );
  const adjusted = speech.flatMap((row) => {
    const [start, end, raw] = row;
    const cue = cues.get(start);
    const words = cue?.end === end && wordsOf(cue, raw);
    return words ? screens(row, words, quiet) : [{ row }];
  });
  const pauses = [];
  for (const [a, b] of quiet) {
    const left = ms(a + 0.36),
      right = ms(b - 0.36);
    // Removing a hesitation on screen must never make its audio a trim candidate.
    if (right - left < 0.15 || adjusted.some(({ row: [x, y] }) => x < right && y > left)) continue;
    pauses.push([left, right]);
  }
  return { speech: adjusted.flatMap(({ row, words }) => display(row, words)), pauses };
}
