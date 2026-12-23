// Only these IDs cross the order / model boundary. No CSS, paths or prompts from the catalog.
export const packs = {
  classic: ['经典农机风', 'song', '#fff1b0', ['left', 'up', 'fade'], '轻点、轻扫', /点击|轻扫|响指|划过/],
  tech: [
    '工业科技风',
    'heavy',
    '#63dcff',
    ['left', 'right', 'up'],
    '机械卡扣、电子确认',
    /机械|卡扣|打字|点击|电子|打卡成功|系统警告|任务完成/,
  ],
  sales: ['爆款营销风', 'heavy', '#ffdf38', ['pop', 'up', 'left'], '盖章、短重音、价格金币', /盖章|咚|金币|收银/],
  warm: ['亲和讲解风', 'sans', '#ffbd78', ['up', 'fade', 'pop'], '轻气泡、清脆提示', /气泡|啵|叮声|叮呤/],
  film: ['高级纪实风', 'song', '#eedec1', ['fade', 'up'], '稀疏柔和轻扫', /柔和|轻扫|轻风|^嗖$/],
  fun: ['趣味互动风', 'sans', '#ff98cd', ['pop', 'right', 'up'], '问答反馈、趣味弹出', /啾|啵|弹出|疑问|回答正确/],
};
export const packNames = Object.keys(packs);
export function resolvePack(value) {
  if (value == null) return null;
  if (
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.preset !== 'string' ||
    !Object.hasOwn(packs, value.preset)
  )
    throw Error('无效的口播风格');
  const {
    preset,
    visual = preset,
    motion = preset,
    sound = preset,
    density = preset === 'film' ? 'low' : preset === 'sales' ? 'high' : 'normal',
  } = value;
  if (
    ![visual, motion, sound].every((k) => typeof k === 'string' && Object.hasOwn(packs, k)) ||
    !['low', 'normal', 'high'].includes(density)
  )
    throw Error('口播风格选项无效');
  return { preset, visual, motion, sound, density };
}
export const coreRules =
  '公共口播剪辑与字幕 V1。复用可靠转写，仅按授权补缺。结合画面和波形保留完整自然的一遍，保护演示、动作等待、机器原声和气口。按成片逐句核对白，按词级时间或停顿分自然短句，保留型号、数值单位、否定条件和因果，疑词标注复核。行业术语按所选行业词库校准。';
export function packRules(v) {
  const p = resolvePack(v);
  if (!p) return '';
  const [, font, color] = packs[p.visual];
  return [
    coreRules,
    '以下包装覆盖原 Skill 的视觉、动效和音效默认值，遵守用户指定范围。',
    '普通字幕与组合字幕统一使用 ' +
      font +
      '，重点 ' +
      color +
      '，动画候选 ' +
      packs[p.motion][3].join('/') +
      '，音效 ' +
      packs[p.sound][4] +
      '，密度 ' +
      p.density +
      '。按语义选择，避免连续重复，优先剪映收藏，普通讲述和机器原声留白。',
    'edit-plan 的 recipe 或 autoGroups 生成新字幕时带上 pack=' + JSON.stringify(p) + ' 控制字幕，音效另写。',
  ].join('\n');
}
export const chatRules = [
  coreRules,
  '可选包装风格 ' + packNames.map((k) => k + '=' + packs[k][0] + '（' + packs[k][4] + '）').join('、'),
  '默认沿用原风格。按要求单独切换视觉、动效或音效。对已有成片只重新包装时复用现有字幕和成片时间，不转写、不重剪。保留手工修改和非目标轨道。新式自动包装轨可用 edit-plan tracks:[{index:字幕轨序号,repack:{preset:"tech"}}] 更新视觉和动画，局部仅给 visual 或 motion。新字幕在 recipe 中传 profile:"speech",picks 和 pack:{preset:"tech",motion:"warm",sound:"film"} 按用户风格替换示例值。替换快速引擎自动音效用 {index:音效轨序号,swapSounds:[[片段ID,原src,新src]]}，保持落点和手工音效，不重复追加。一次提交并核对。',
].join('\n');
export function groupLook(p, active, i) {
  const [, font, color] = packs[p.visual],
    moves = packs[p.motion][3];
  return {
    font: active ? font : font === 'heavy' ? 'sans' : font,
    color: active ? color : '#ffffff',
    motion: active ? moves[i % moves.length] : moves.at(-1),
  };
}
export function packCSS(p) {
  const [, font, color] = packs[p.visual],
    m = packs[p.motion][3][0];
  const start = {
    up: 'translate:0 .28em',
    left: 'translate:-.45em 0',
    right: 'translate:.45em 0',
    pop: 'scale:.76',
    fade: 'scale:1',
  }[m];
  return [
    '::cue { --font: ' +
      (font === 'song' ? '"Songti SC",serif' : '"PingFang SC",sans-serif') +
      '; --weight: ' +
      (font === 'heavy' ? 900 : 700) +
      '; --size: 5cqmin; --color: #ffffff; --stroke: .05em; --stroke-color: #201e1d; --box: transparent; --in: cf-enter; --in-time: ' +
      (p.motion === 'film' ? '.32s' : '.18s') +
      '; }',
    '::cue(.key) { color: ' + color + '; font-size: 1.28em; font-weight: 800; }',
    '@keyframes cf-enter { from { opacity: 0; ' + start + '; } to { opacity: 1; translate: 0 0; scale: 1; } }',
  ].join('\n');
}
