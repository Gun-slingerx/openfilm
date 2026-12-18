import { relatedFolder, relatedFolders, roleOf } from '../../../../src/timeline-role.mjs';
import type { MediaListing, WorkspaceResource } from './workspace-resources.ts';

export type MediaRole = 'original' | 'related';
type Options = {
  sources: readonly string[];
  generated: (file: WorkspaceResource) => boolean;
  identities?: Record<string, string>;
  roles?: Record<string, MediaRole>;
  shared?: readonly string[];
  reveal?: string;
};

function normalized(src: string) {
  const path = src.split(/[?#]/, 1)[0]!.replace(/^(?:\.\/)+/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

// A view over the shared listing. Paths always remain relative to the active film.
// Never use basename/suffix matching: sibling timelines routinely contain identical names.
export function timelineMedia(pool: MediaListing, options: Options) {
  const files = [...pool.files, ...pool.pages];
  const paths = new Set(files.map((f) => f.path));
  const uses = new Map<string, number>();
  const rawSources = new Map<string, Set<string>>();
  for (const src of options.sources) {
    const path = paths.has(src) ? src : normalized(src);
    if (!rawSources.has(path)) rawSources.set(path, new Set());
    rawSources.get(path)!.add(src);
    uses.set(path, (uses.get(path) ?? 0) + 1);
  }
  const shared = new Set(options.shared);
  const related = new Set<string>();
  const originals: WorkspaceResource[] = [];
  const groups = new Map<string, WorkspaceResource[]>();
  const others: WorkspaceResource[] = [];
  const visibleDirs = new Set<string>(pool.made ?? []);
  const hiddenDirs = new Set<string>();
  for (const f of files) {
    if (/^(?:\.\.\/|timelines\/)/.test(f.path) && !uses.has(f.path) && !shared.has(f.path)) {
      others.push(f);
      continue;
    }
    const rel = f.path.startsWith('assets/') ? f.path.slice(7) : '';
    const role = options.roles?.[f.path] ?? roleOf(f, options.generated(f));
    let dir = rel;
    while (dir.includes('/')) {
      dir = dir.slice(0, dir.lastIndexOf('/'));
      (role === 'related' ? hiddenDirs : visibleDirs).add(dir);
    }
    if (role === 'original') {
      originals.push(f);
      continue;
    }
    const id = options.identities?.[f.path];
    const key = shared.has(f.path) ? 'path:' + f.path : id ? 'content:' + id : f.link?.to && !f.link.missing ? 'link:' + f.link.to : 'path:' + f.path;
    const aliases = groups.get(key) ?? [];
    aliases.push(f);
    groups.set(key, aliases);
  }
  const aliases = new Map<string, readonly string[]>();
  for (const group of groups.values()) {
    const face = group.find((f) => f.path === options.reveal) ?? group.find((f) => uses.has(f.path)) ?? group[0]!;
    const count = group.reduce((n, f) => n + (uses.get(f.path) ?? 0), 0);
    if (count) uses.set(face.path, count);
    related.add(face.path);
    aliases.set(
      face.path,
      group.map((f) => f.path)
    );
    originals.push(face);
  }
  const directoryOf = (path: string) => path.startsWith('assets/') ? relatedFolder(path.slice(7)) : '';
  const directories = relatedFolders.filter(name => pool.dirs.includes(name) ||
    originals.some(f => related.has(f.path) && directoryOf(f.path) === name));
  const listing: MediaListing = {
    ...pool,
    files: originals,
    pages: [],
    dirs: pool.dirs.filter((d) => !relatedFolder(d) && (!hiddenDirs.has(d) || visibleDirs.has(d) || pool.linkedDirs?.[d])),
    made: pool.made?.filter(d => !relatedFolder(d)),
  };
  // Never rename or delete a physical folder whose contents are partially hidden.
  const foldersWithRelated = new Set(Array.from(hiddenDirs, dir => 'assets/' + dir));
  const references = (path: string) => (aliases.get(path) ?? [path]).flatMap(key => [...(rawSources.get(key) ?? [])]);
  return { listing, related, directories, directoryOf, references, uses, others, aliases, foldersWithRelated };
}

export const relatedKinds = ['字幕', '音效', '音乐', '配音', '音频', '贴纸', '特效', '转场', '图片', '视频', '其他'] as const;
export type RelatedKind = typeof relatedKinds[number];
export type Usage = 'all' | 'used' | 'unused';

export function relatedKind(f: WorkspaceResource, verb?: string): RelatedKind {
  if (/\.(vtt|srt|ass|ssa|lrc)$/i.test(f.name)) return '字幕';
  const text = '/' + [f.path, f.link?.to ?? ''].join('/').replaceAll('\\', '/');
  if (f.kind === 'audio') {
    if (verb === 'music') return '音乐';
    if (verb === 'sfx') return '音效';
    if (verb === 'voice' || verb === 'tts') return '配音';
    if (/\/(music|bgm|配乐|音乐)([._ /-]|$)/i.test(text)) return '音乐';
    if (/\/(voiceovers?|tts|narration|配音|旁白)([._ /-]|$)/i.test(text)) return '配音';
    if (/\/(sound-effects|sfx|jianying|whoosh|pop|sweep|soft-pop|soft-whoosh|音效|转场)([._ /-]|$)/i.test(text)) return '音效';
    return '音频';
  }
  if (/\/(stickers?|贴纸)([._ /-]|$)/i.test(text)) return '贴纸';
  if (/\/(transitions?|转场)([._ /-]|$)/i.test(text)) return '转场';
  if (f.kind === 'mg' || /\/(effects?|vfx|特效)([._ /-]|$)/i.test(text)) return '特效';
  return f.kind === 'video' ? '视频' : f.kind === 'image' ? '图片' : '其他';
}

export function relatedMatches(file: WorkspaceResource, count: number, kind: RelatedKind | 'all', usage: Usage, verb?: string) {
  return (usage === 'all' || (usage === 'used') === (count > 0)) && (kind === 'all' || relatedKind(file, verb) === kind);
}
