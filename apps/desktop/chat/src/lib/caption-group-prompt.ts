// Use the current message's skill pills, including on turns where SKILL.md was already sent.
import { chatRules } from 'openfilm/kernel/speech-packs';
import { referenceRules } from 'openfilm/kernel/speech-skills';
export function captionGroupPrompt(skills: readonly string[]): string {
  const selected = referenceRules(skills);
  if (selected) return '\n\n' + chatRules + '\n' + selected;
  const zhugo = skills.includes('zhugo-nongji-koubo');
  const rules = skills.some((s) => s.endsWith('-nongji-koubo') || s.endsWith('cutflow-koubo'))
    ? '\n\n' + chatRules
    : '';
  if (rules && !zhugo) return rules;
  if (skills.length && !zhugo) return '';
  const profile = zhugo ? 'zhugo-nongji-koubo' : 'speech';
  return (
    rules +
    `\n\n[Desktop speech caption packaging only, when requested. Respect plain subtitles, limits and existing manual edits. In the same edit-plan select sparse semantic highlights from the finished speech and visible free space. Add autoGroups with profile "${profile}" to the speech row. Read the whole speech before picking. Rank concrete differentiators and price gaps over introductions, repeated summaries and unchanged specs. Use picksOnly:true and picks as described by edit-plan. Use focus for the exact product noun, benefit or amount, never a lead-in. Pair nearby contrasting values via compareWith. Keep real uncertainty and units. For a limited range use picksOnly:true. Choose side and y from the shot. Prefer existing track index with autoGroups alone for styling existing speech. Do not rewrite existing manual groups. Leave plain dialogue alone. ${
      zhugo
        ? '祝哥-农机口播：保留白色宋体正文。型号优先 model_number，小字引导、大白数字、浅黄后缀紧排。载重、马力用 number_emphasis，同句两个选项用 comparison，避免重复新老款标题。整片先找真实选配差异、舒适配置、差价与购买理由。跨句讲同类选配时必须成对选出双方的具体词，第二项用 compareWith 回指第一项。价格差保留原话，选金额或量级作 focus。不要重复套用旧版重点字动画。型号整句一条，保留真实词级时间，避开脸、手和铭牌。保留原声，音效仅由原音效流程添加一次。'
        : 'No client-specific styling.'
    }]`
  );
}
