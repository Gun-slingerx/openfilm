export const relatedFolders = ['cover-references', 'image', 'transcripts'];
/** @param {string} rel Path relative to the assets directory. */
export function relatedFolder(rel) {
  const first = rel.split('/')[0];
  return relatedFolders.includes(first) ? first : '';
}

// Same fallback for the desktop gallery and agent discovery. Provenance wins over the extension.
/** @param {{path:string,kind:string,name:string,link?:{to:string}}} file @param {boolean} generated */
export function roleOf(file, generated) {
  if (
    generated ||
    (file.kind === 'audio' && /(?:^|\/)(?:sfx|music|sound-effects|音效|配乐)\//i.test(file.link?.to ?? '')) ||
    file.kind === 'mg' ||
    /\.(vtt|srt|ass|ssa|lrc)$/i.test(file.name)
  )
    return 'related';
  const path = file.path.replace(/^.*?assets\//, '');
  if (
    relatedFolder(path) ||
    /^(?:audio\/)?(?:related|sfx|sound-effects|transcripts?|music|bgm|generated|stickers?|effects?|transitions?|captions?|subtitles?|covers?|voiceovers?|tts|音效|特效|字幕|配乐|贴纸|转场|封面|配音|关联素材)\//i.test(
      path
    )
  )
    return 'related';
  if (
    file.kind === 'audio' &&
    /^(?:sfx|bgm|tts|voiceover|jianying|whoosh|pop|sweep|soft-pop|soft-whoosh|音效|配乐|转场)(?:[-_. ]|$)/i.test(file.name)
  )
    return 'related';
  return 'original';
}
