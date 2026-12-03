import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alphaChannel, packChannels } from './vision-pixels.mjs';

test('mask alpha and packing preserve every byte, including absent and short channels', () => {
  for (const n of [0, 1, 31, 512 * 910]) {
    const rgba = Uint8ClampedArray.from({ length: n * 4 }, (_, i) => (i * 73 + (i >> 4)) % 256);
    const expected = Uint8Array.from({ length: n }, (_, i) => rgba[i * 4 + 3]);
    assert.deepEqual(alphaChannel(rgba), expected);
    for (const channels of [[expected], [null, expected, undefined, expected], [expected, expected, expected, expected], [new Uint8Array([255, 0]), null]]) {
      const legacy = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) legacy[i * 4 + c] = channels[c]?.[i] ?? 0;
      assert.deepEqual(packChannels(n, channels), legacy);
    }
  }
});
