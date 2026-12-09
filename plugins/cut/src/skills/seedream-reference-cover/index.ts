import skill from './SKILL.md?raw';
export const COVER_SKILL_ID = 'seedream-reference-cover';
export function referenceCoverPrompt(request: string, ratio: string, language: string, references: number): string {
  if (!request.trim()) throw new Error('请输入封面标题，或明确说明需要 AI 拟标题');
  if (!Number.isInteger(references) || references < 0) throw new Error('参考图片数量无效');
  const rules=skill.split('## 生成规则\n')[1]?.split('## 应用流程')[0]?.trim();
  if (!rules) throw new Error('封面内部 Skill 加载失败');
  return [`内部 Skill：${COVER_SKILL_ID}`,rules,
    `本次输入：图片1为原始底图。${references ? `图片2为主参考；共有${references}张风格参考图。` : '本次没有风格参考图，按自由设计处理，不声称参考了图片。'}`,
    `目标比例：${ratio}；文字语言：${language}。`,
    `用户本次要求：\n${request.trim()}`].join('\n\n');
}
