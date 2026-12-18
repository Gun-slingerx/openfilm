import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { assemble, renderJob, fingerprint } from './workbench-film.mjs';
test('multi-clip editable film, preview and approved export', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cf-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const color of ['blue', 'red'])
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=' + color + ':s=90x160:d=0.6',
        '-f',
        'lavfi',
        '-i',
        'sine=d=0.6',
        color + '.mp4',
      ],
      { cwd: root }
    );
  await assemble(root, ['red.mp4', 'blue.mp4'], {
    head: 100,
    tail: 100,
    volume: 80,
  });
  const h = await fingerprint(root);
  const film = await readFile(join(root, 'film.html'), 'utf8');
  assert.ok(film.indexOf('red.mp4') < film.indexOf('blue.mp4'));
  for (const approved of [null, h])
    await renderJob(root, approved, undefined, async (file, hash) => {
      assert.equal(h, hash);
      const duration = Number(
        execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
      );
      assert.ok(Math.abs(duration - 0.8) < 0.1, String(duration));
    });
  await writeFile(join(root, 'film.html'), film + ' ');
  await assert.rejects(renderJob(root, h), /revision/);
});

import { keepRanges } from './workbench-film.mjs';
import { storageUrl, signed } from './workbench.mjs';
import { generateKeyPairSync, verify } from 'node:crypto';
test('pause compression keeps short edge clips and natural gaps', () => {
  assert.deepEqual(
    keepRanges(0, 6, [
      [0, 1],
      [2, 4],
      [5, 6],
    ]),
    [
      [0, 2.14],
      [3.86, 6],
    ]
  );
});
test('signed bridge rejects external storage and modified bodies', () => {
  assert.throws(() => storageUrl('https://example.com/editing/v1/abc'));
  assert.throws(() => storageUrl('https://cutflow-public-assets-20261105.oss-cn-heyuan.aliyuncs.com/other'));
  const kp = generateKeyPairSync('ed25519');
  const { body, headers } = signed(
    { key: 'test', secret: kp.privateKey.export({ type: 'pkcs8', format: 'pem' }), account: 'editor' },
    { action: 'poll' },
    1
  );
  const valid = (v) =>
    verify(null, Buffer.from(v), kp.publicKey, Buffer.from(headers['X-CF-Signature'], 'base64'));
  assert.ok(valid(body));
  assert.equal(JSON.parse(body).protocol, 2);
  assert.ok(!('co' in JSON.parse(body)));
  assert.ok(!valid(body + ' '));
});
test('OSS signed media URLs preserve encoded separators and reject paths outside the order', () => {
  const host = 'https://cutflow-public-assets-20261105.oss-cn-heyuan.aliyuncs.com/';
  const key = 'editing/v1/' + 'a'.repeat(32) + '/' + 'b'.repeat(32) + '.mp4';
  for (const path of [key, encodeURIComponent(key)]) {
    const url = host + path + '?uploadId=abcd%2Fef&partNumber=1';
    assert.equal(storageUrl(url).href, url);
  }
  for (const path of [
    key + '%2F..%2Fother',
    encodeURIComponent(encodeURIComponent(key)),
    'editing%2Fv1%2F..%2Fsecret',
  ]) {
    assert.throws(() => storageUrl(host + path));
  }
});
