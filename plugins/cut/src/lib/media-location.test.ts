import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaLocations } from './media-location.ts';

test('locate duplicate sounds in playback order, keeping the edit and sibling untouched', () => {
  const blocks = Object.freeze([
    { src: 'assets/a.mp3', startMs: 10500 },
    { src: '../../assets/a.mp3', startMs: 500 },
    { src: 'assets/b.mp3', startMs: 2700 },
    { src: 'assets/a.mp3', startMs: 5500 },
  ]);
  assert.deepEqual(mediaLocations(blocks, ['assets/a.mp3','assets/b.mp3']), [blocks[2], blocks[3], blocks[0]]);
  assert.equal(blocks[0]!.startMs, 10500);
  assert.deepEqual(mediaLocations([], ['assets/a.mp3']), []);
});

test('caption location uses cue times and respects file boundaries', () => {
  const blocks = [
    { cue: { src: 'captions/a.vtt' }, startMs: 5200 },
    { cue: { src: 'assets/a.vtt' }, startMs: 2000 },
    { cue: { src: 'captions/a.vtt' }, startMs: 100 },
  ];
  assert.deepEqual(mediaLocations(blocks, ['captions/a.vtt']), [blocks[2], blocks[0]]);
});
