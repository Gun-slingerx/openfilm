// @ts-check
import { createHash } from 'node:crypto';
/** Compare the complete freshly-read representation, not a watcher hint or TTL.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {unknown} body */
export function conditionalJson(req, res, body) {
  const text = JSON.stringify(body);
  const tag = `"${createHash('sha256').update(text).digest('hex')}"`;
  const same = req.headers['if-none-match'] === tag;
  res.writeHead(same ? 304 : 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', etag: tag });
  res.end(same ? undefined : text);
}
