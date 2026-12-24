import { test } from 'node:test';
import assert from 'node:assert/strict';

/** A dictionary as a system shows it: its module read afresh, with that system's `navigator.platform`. */
async function dictionaryOn(platform: string, file: string, name: string) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { platform }, configurable: true });
  try {
    return (await import(`../i18n/${file}?${platform}`))[name];
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
  }
}

test('OpenFilm’s recycle bin, where a deleted project goes, has one name on every system', async () => {
  for (const platform of ['Win32', 'MacIntel', 'Linux x86_64']) {
    for (const [file, name, bin] of [['en.ts', 'en', 'the Recycle Bin'], ['zh-CN.ts', 'zhCN', '回收站'], ['ja.ts', 'ja', 'ごみ箱'], ['es.ts', 'es', 'la Papelera de reciclaje']]) {
      const words = await dictionaryOn(platform, file, name);
      assert.ok(words.confirm.deleteDesc.includes(bin), `${platform}, ${file}: a project deleted`);
      assert.ok(words.projects.deleteFolderHint.includes(bin), `${platform}, ${file}: a folder of projects deleted`);
    }
  }
});

test('a deleted file, picture or canvas goes to the system’s own trash, named as that system does', async () => {
  const words = async (platform: string, file: string, name: string) => await dictionaryOn(platform, file, name);
  assert.match((await words('MacIntel', 'en.ts', 'en')).assets.deleteConfirm, /the Trash/);
  assert.match((await words('Win32', 'en.ts', 'en')).assets.deleteConfirm, /the Recycle Bin/);
  assert.match((await words('Linux x86_64', 'en.ts', 'en')).canvas.boards.removed, /the trash/);
  assert.match((await words('MacIntel', 'zh-CN.ts', 'zhCN')).media.deleteManyConfirm, /废纸篓/);
  assert.match((await words('Win32', 'zh-CN.ts', 'zhCN')).media.deleteManyConfirm, /回收站/);
  assert.match((await words('MacIntel', 'es.ts', 'es')).assets.deleteConfirm, /la Papelera/);
});

test('desktop conversations stay in the application recycle bin for seven days on every platform', async () => {
  for (const platform of ['MacIntel','Win32','Linux']) {
    assert.match((await dictionaryOn(platform,'en.ts','en')).desktopNavigation.deleteBody, /recycle bin for 7 days/i);
    assert.match((await dictionaryOn(platform,'zh-CN.ts','zhCN')).desktopNavigation.deleteBody, /回收站，保留 7 天/);
  }
});
