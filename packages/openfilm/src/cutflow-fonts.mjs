// The user's private CutFlow library. Full faces are served to the film, small name samples to the menu.
import { readFileSync, statSync, createReadStream } from 'node:fs';
import { join } from 'node:path';
import { savedRoot } from './locations.mjs';

let cached;
/** @returns {{ label: string, family: string, file: string, preview: string }[]} */
export function cutflowFonts() {
  const folder = join(savedRoot(), '剪映字体');
  const manifest = join(folder, 'fonts.json');
  try {
    const stamp = statSync(manifest).mtimeMs;
    if (cached?.folder === folder && cached.stamp === stamp) return cached.rows;
    const rows = JSON.parse(readFileSync(manifest, 'utf8')).filter(row =>
      typeof row.label === 'string' && /^[\p{L}\p{N} ·（）_-]+$/u.test(row.label)
      && row.family === 'CutFlow · ' + row.label && /^[a-f0-9]{64}\.(ttf|otf)$/.test(row.file)
      && row.preview === 'sample-' + row.file);
    cached = { folder, stamp, rows };
    return rows;
  } catch { return []; }
}

export function serveCutflowFonts(req, res, path, headers) {
  const match = /\/__film\/cutflow-fonts\/(fonts\.css|[a-f0-9]{64}\.(?:ttf|otf))$/.exec(path);
  if (!match) return false;
  const name = match[1];
  const rows = cutflowFonts();
  if (name === 'fonts.css') {
    const css = rows.map(row => `@font-face{font-family:"${row.family}";src:url("${row.file}");font-display:block}`).join('\n');
    res.writeHead(200, { ...headers, 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' }).end(req.method === 'HEAD' ? undefined : css);
  } else if (!rows.some(row => row.file === name)) {
    res.writeHead(404, headers).end();
  } else {
    const file = join(savedRoot(), '剪映字体', name);
    const stream = createReadStream(file);
    stream.on('error', () => { if (!res.headersSent) res.writeHead(404, headers); res.end(); });
    stream.on('open', () => {
      res.writeHead(200, { ...headers, 'content-type': name.endsWith('.ttf') ? 'font/ttf' : 'font/otf', 'cache-control': 'max-age=86400' });
      if (req.method === 'HEAD') { stream.destroy(); res.end(); } else stream.pipe(res);
    });
  }
  return true;
}
