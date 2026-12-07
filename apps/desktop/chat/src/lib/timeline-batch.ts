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
