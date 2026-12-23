import { packNames, packs, packRules } from './speech-packs.mjs';

// Individual operations can be combined, but none implies permission to run the whole workflow.
export const steps = {
  'cutflow-rough-cut': '口播粗剪',
  'cutflow-asr': '字幕识别、校对与语义分句',
  'cutflow-segments': '字幕语义分句',
  'cutflow-motion': '字幕动效',
  'cutflow-sfx': '字幕音效搭配',
};

export const styles = Object.fromEntries(packNames.map((key) => ['cutflow-style-' + key, key]));
export const referenceIds = [...Object.keys(steps), ...Object.keys(styles)];

export function speechReferences(names) {
  const ids = [...new Set(names.map((name) => name.replace(/^local-/, '')))];
  return {
    operations: ids.filter((id) => Object.hasOwn(steps, id) &&
      !(id === 'cutflow-segments' && ids.includes('cutflow-asr'))),
    presets: ids.filter((id) => Object.hasOwn(styles, id)).map((id) => styles[id]),
    workflows: ids.filter((id) => !referenceIds.includes(id)),
  };
}

export function referenceRules(names) {
  const { operations, presets, workflows } = speechReferences(names);
  if (!operations.length && !presets.length) return '';
  const rules = ['按本条消息的技能引用和用户指令执行。多项操作合并为一次计划。风格只决定表现，单独选风格时仅包装现有字幕，不自动重剪。'];
  if (operations.length && !workflows.length) rules.push('本次操作范围为 ' + operations.map((id) => steps[id]).join('、') + '。保留未指定模块。');
  if (presets.length === 1) {
    rules.push('本条选用' + packs[presets[0]][0] + '。显式指定的单项要求优先。', packRules({ preset: presets[0] }));
  } else if (presets.length > 1) {
    rules.push('多套风格按用户标明的视觉、动效或配声分工组合。未说明分工时先询问，不要自行覆盖。');
  }
  return rules.join('\n');
}
