import { clippedEnding } from './speech-timing.mjs';

// Check edits against the original sentence, not against rendered markup.
const units =
  /[0-9]+(?:\.[0-9]+)?(?:公里|千米|公斤|千克|毫米|厘米|马力|千瓦|毫升|分钟|小时|万元|升|元|吨|斤|米|亩|%|％)/gu;
const count = { 一: 1, 二: 2, 两: 2, 双: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function numbers(s) {
  return (
    s
      .replace(/[一二两双三四五六七八九](?=喷头|缸|驱|轮|轴|挡|个|台|件|吨|升|米|亩|元|分钟)/g, (c) => String(count[c]))
      .match(/\d+(?:\.\d+)?/g)
      ?.join('/') ?? ''
  );
}

export function proofread(input, decision) {
  const uncertain = new Set(Array.isArray(decision.uncertain) ? decision.uncertain : []);
  const seenValues = new Set();
  let hasOpening = false;
  const correct = {},
    focus = {},
    picks = new Map((decision.picks ?? []).map((p) => [p.id, { ...p }]));
  for (const [index, source] of input.sources.entries()) {
    for (const [n, [, , raw]] of source.speech.entries()) {
      const id = index + '.' + n;
      const patch = decision.correct?.[id];
      let text = raw;
      if (patch !== undefined) {
        if (
          !Array.isArray(patch) ||
          patch.length !== 2 ||
          !patch.every((s) => typeof s === 'string' && s.trim() && !/[<>\r\n]/.test(s)) ||
          patch[1].length > patch[0].length + 4 ||
          !raw.includes(patch[0])
        )
          throw Error('invalid correction ' + id);
        text = raw.replace(patch[0], () => patch[1]);
        // A name in the conversation title can clarify a homophone, never
        // substitute a form of address for the spoken self-introduction.
        const intro = raw.match(/我是([大小老])(\p{Script=Han})(?=[啊呀哦，。！\s]|$)/u);
        if (intro && input.speakerHint && text.includes('我是' + input.speakerHint)) {
          const name = input.speakerHint.slice(0, -1);
          text = name.length === 1 ? raw.replace(intro[0], '我是' + intro[1] + name) : raw;
          uncertain.add(id);
        }
        if (numbers(text) !== numbers(raw) || (raw.match(units) ?? []).some((u) => !text.includes(u))) {
          text = raw;
          uncertain.add(id);
        }
        // Dangling conjunctions after a corrected part name before a specification.
        text = text.replace(/(喷头|发动机|马力|轴距|流量|功率|容量)加是(?=\d)/gu, '$1是');
      }
      // An immediate restart can repeat the noun with a more specific subject.
      text = text.replace(/^(?:它|这个|这台)(的[\p{Script=Han}]{2,4})([\p{Script=Han}]{2,7})\1([，。！]?)$/u, '$2$1$3');
      if (n === source.speech.length - 1 && text === raw) {
        const ending = clippedEnding(source);
        if (ending) {
          text = ending;
          uncertain.add(id);
        }
      }
      if (text !== raw) correct[id] = [raw, text];
      const pick = picks.get(id);
      if (pick && /^(?:哈[喽啰]|嗨|大家好|各位好|你好)+[啊呀，。！!\s]*$/u.test(text)) picks.delete(id);
      // A greeting is not the subject. Use a short launch phrase when the
      // first substantive group would otherwise arrive well into the talk.
      if (index === 0 && source.speech[n][0] < 8 && picks.has(id)) hasOpening = true;
      const launch = text.match(/(?:\d{2,4}款)?(?:新品|新款|新机型|新车型|全新上市|重磅升级)/u);
      if (launch && index === 0 && !hasOpening && source.speech[n][0] < 8) {
        const previous = source.speech[n - 1]?.[2];
        const product =
          previous &&
          /^[\p{Script=Han}A-Za-z0-9-]{3,10}$/u.test(previous) &&
          !/^(?:大家|咱们|我是|今天|各位|然后|我们)/.test(previous);
        const row = product ? '0.' + (n - 1) : id;
        picks.set(row, { id: row, focus: product ? previous : launch[0] });
        hasOpening = true;
      }
      if (launch && !picks.has(id)) focus[id] = launch[0];
      const quantities = text.match(units) ?? [];
      const key = decision.focus?.[id];
      if (key) focus[id] = key;
      if (quantities.length === 1) {
        const value = quantities[0];
        // Prefer a complete value over an entire sentence that leaves a stray connector.
        if (pick?.focus?.includes(value) || (pick?.focus && !text.includes(pick.focus))) pick.focus = value;
        if (!pick && !key && !seenValues.has(value) && !/(分钟|小时)$/.test(value)) focus[id] = value;
        seenValues.add(value);
      }
    }
  }
  return { ...decision, picks: [...picks.values()], focus, correct, uncertain: [...uncertain] };
}
