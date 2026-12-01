import type { FileMeta } from './library-meta';

export const audioCategories: Record<string, string[]> = {
  剪映音效: ['字幕弹出与提示', '转场与划过', '人声与现场反应', '综艺与卡通', '机械与交通', '生活与美食', '自然与动物', '打击与爆破', '游戏与科幻', '氛围与悬疑', '乐器与配乐片段', '待试听'],
  剪映音乐: ['舒缓日常', '阳光轻快', '放克与时尚律动', '运动与快剪', '国潮与节庆', '趣味与情绪', '待试听'],
};

export function inAudioCategory(path: string, meta: FileMeta | undefined, starred: ReadonlySet<string>, category?: string) {
  if (!category) return true;
  if (category === '收藏') return starred.has(path);
  const tag = meta?.tags?.find(value => value.startsWith('剪映分类·'));
  return (tag?.slice('剪映分类·'.length) ?? '待试听') === category;
}
