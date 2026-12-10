export type TimelineChoice = { id: string; name: string; deleted?: boolean; conversation?: string };

// Numbers are meaningful only next to 时间线 or in a list following it.
export function namedTimelines(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/时间线\s*(\d+(?:(?:\s*(?:和|与|及|、|,|，)\s*)(?:时间线\s*)?\d+)*)/gu)) {
    for (const number of match[1]!.match(/\d+/g) ?? []) names.push('时间线' + number);
  }
  return [...new Set(names)];
}

export function resolveNames(names: string[], choices: TimelineChoice[]) {
  return names.map(name => {
    const match = choices.filter(c => !c.deleted && c.name.replace(/\s+/g, '') === name);
    if (match.length !== 1) throw new Error(`请在「@时间线」中选择目标：「${name}」${match.length ? '有重名' : '未找到'}。`);
    return match[0]!;
  });
}

export async function runRemaining<T extends { state: string }>(
  rows: T[], execute: (row: T) => Promise<boolean>, save: () => void,
) {
  for (const row of rows) {
    if (row.state === '已完成') continue;
    try {
      row.state = await execute(row) ? '已完成' : '待重试';
    } catch (error) {
      row.state = '待重试';
      save();
      throw error;
    }
    save();
    if (row.state === '待重试') break;
  }
}

export type FolderGroup = { folder: string; files: string[] };
export function wantsFolderBatch(text: string): boolean {
  return /文件夹|目录/.test(text) && /剪辑|剪|包装|字幕|转写/.test(text)
    && /分别|各自|每个|每组|各放/.test(text) && /时间线|时间轴/.test(text)
    && !/不要(?:分别|分开)|不要剪|别剪|先不|仅分析|只分析|合成一条|合并|拼接成/.test(text);
}
export function folderGroups(text: string, files: readonly {path:string}[]): FolderGroup[] {
  const groups=new Map<string,string[]>();
  for(const {path} of files){
    if(!/\.(?:mp4|mov|m4v|mkv|avi|webm|mts|m2ts)$/i.test(path))continue;
    const match=path.match(/^(.*?assets\/[^/]+)\/.+/);
    if(!match)continue;
    const folder=match[1]!;
    const list=groups.get(folder)??[]; if(!list.includes(path))list.push(path);groups.set(folder,list);
  }
  let result=[...groups].map(([folder,files])=>({folder,files})).sort((a,b)=>a.folder.localeCompare(b.folder,'zh-CN',{numeric:true}));
  const explicit=result.filter(g=>text.includes('「'+g.folder.split('/').at(-1)+'」')||text.includes('“'+g.folder.split('/').at(-1)+'”')||text.includes('"'+g.folder.split('/').at(-1)+'"'));
  if(explicit.length)result=explicit;
  const n=text.match(/([2-9]|10|两|二|三|四|五|六|七|八|九|十)\s*(?:个|组)?\s*(?:文件夹|目录|视频)/)?.[1];
  const count=n?Number(n)||({'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10} as Record<string,number>)[n]:undefined;
  if(result.length<2 || result.length>10 || (count!==undefined && result.length!==count))throw new Error(`无法唯一确定素材分组：发现 ${result.length} 个视频文件夹${count?`，指令要求 ${count} 组`:''}。请用引号注明要处理的文件夹名称；不会仅执行当前时间线。`);
  return result;
}

/** Reuse a timeline only when its video sources unambiguously belong to one group. */
export function matchFolderTimeline(groups: FolderGroup[], sources: readonly string[]): number | null {
  const video=sources.filter(s=>/\.(mp4|mov|m4v|mkv|avi|webm|mts|m2ts)(?:[#?].*)?$/i.test(s));
  if(!video.length)return null;
  const matches=video.map(src=>{
    const file=src.split(/[?#]/)[0]!.split('/').at(-1);
    const candidates=groups.flatMap((g,i)=>g.files.some(p=>p.split('/').at(-1)===file)?[i]:[]);
    return candidates.length===1?candidates[0]:null;
  });
  return matches.every(i=>i!==null && i===matches[0])?matches[0]!:null;
}

/** Preflight every group before mutation; preserve populated timelines, reuse empty retry targets. */
export async function allocateFolderTimelines(
  groups: FolderGroup[],
  snapshots: {item: TimelineChoice; clips: {src:string}[]}[],
  create: (group: FolderGroup) => Promise<TimelineChoice>,
) {
  const matches = groups.map((group, index) => {
    const found = snapshots.filter(s => matchFolderTimeline(groups, s.clips.map(c => c.src)) === index);
    if(found.length > 1) throw new Error('素材组 '+group.folder+' 对应多条已有时间线，请通过 @时间线 明确选择。');
    return found[0]?.item;
  });
  const used = new Set(matches.filter((item): item is TimelineChoice => Boolean(item)).map(item => item.id));
  const result: {target:TimelineChoice;group:FolderGroup}[] = [];
  for(const [index, group] of groups.entries()) {
    const empty = snapshots.filter(s => !s.clips.length && !used.has(s.item.id));
    const target = matches[index]
      ?? empty.find(s => s.item.name === group.folder.split('/').at(-1))?.item
      ?? empty[0]?.item
      ?? await create(group);
    used.add(target.id);
    result.push({target,group});
  }
  return result;
}
