import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectOf, keyOf, otherWayOf, pickOf, resolvePick, wayOf, type CatalogModel } from './models.ts';
import type { ProvidersState } from './providers.ts';

const v4: CatalogModel = { key: 'elevenlabs/eleven_v4', name: 'Eleven v4', maker: 'elevenlabs', recommended: true, ways: [
  { via: 'elevenlabs', model: 'eleven_v4', pays: 'key', ready: true },
  { via: 'openfilm', model: 'elevenlabs/eleven_v4', pays: 'credits', ready: true },
] };
const tts2: CatalogModel = { key: 'inworld/inworld-tts-2', name: 'TTS-2', maker: 'inworld', ways: [{ via: 'openfilm', model: 'inworld/inworld-tts-2', pays: 'credits', ready: false }] };
const state = {
  providers: [{ id: 'elevenlabs', name: 'ElevenLabs' }, { id: 'openfilm', name: 'OpenFilm' }],
  catalog: { tts: [v4, tts2] },
  defaults: { tts: { key: v4.key, via: 'elevenlabs', model: 'eleven_v4', chosen: false } },
} as unknown as ProvidersState;

test('a place\'s pick: the model it names, the way it names while that runs; else the default', () => {
  assert.equal(keyOf('openfilm', 'elevenlabs/eleven_v4'), keyOf('elevenlabs', 'eleven_v4'));
  const follows = resolvePick(state, 'tts', null);
  assert.deepEqual([follows?.entry.key, follows?.way?.via, follows?.following], [v4.key, 'elevenlabs', true]);
  const credits = resolvePick(state, 'tts', { via: 'openfilm', model: 'elevenlabs/eleven_v4' });
  assert.deepEqual([credits?.entry.key, credits?.way?.pays, credits?.following], [v4.key, 'credits', false]);
  const cannot = resolvePick(state, 'tts', { via: 'openfilm', model: 'inworld/inworld-tts-2' });
  assert.deepEqual([cannot?.entry.key, cannot?.way], [tts2.key, null], 'a model that cannot run is still the one picked');
});

test('a model\'s ways: the first ready, the other one, the pick that runs it, and what connects one that cannot run', () => {
  assert.equal(wayOf(v4)?.via, 'elevenlabs');
  assert.equal(otherWayOf(v4, wayOf(v4))?.pays, 'credits');
  assert.deepEqual(pickOf(v4, v4.ways[1]), { via: 'openfilm', model: 'elevenlabs/eleven_v4' });
  assert.deepEqual(connectOf(state, tts2), { provider: 'openfilm' }, 'no key of its own here: the OpenFilm account');
  assert.deepEqual(connectOf(state, { ...v4, ways: v4.ways.map((w) => ({ ...w, ready: false })) }), { provider: 'openfilm' }, 'signing in first, when OpenFilm runs it');
  assert.deepEqual(connectOf(state, { ...v4, ways: [{ ...v4.ways[0]!, ready: false }] }), { provider: 'elevenlabs' }, 'else its maker\'s key');
});

test('Doubao Speech and Ark have separate visible settings and key status', async () => {
  const { readFileSync } = await import('node:fs');
  const { foldGroups, providerOrder, membersOf } = await import('./providers.ts');
  const rows = ['doubao', 'volcengine'].map(id => {
    const path = new URL(`../../../../../../plugins/${id}/plugin.json`, import.meta.url);
    const plugin = JSON.parse(readFileSync(path, 'utf8')).extensions['dev.openfilm'];
    return { ...plugin.service, id, name: plugin.title['zh-CN'], source: id === 'volcengine' ? 'file' : null };
  });
  const shown = foldGroups(rows);
  const order = providerOrder(shown);
  assert.deepEqual(order.connected.map(p => p.name), ['火山方舟']);
  assert.deepEqual(order.recommended.map(p => p.name), ['豆包语音']);
  for (const row of rows) assert.deepEqual(membersOf(row.id, rows), [row]);
  assert.deepEqual(rows.map(p => p.key.env), ['DOUBAO_SPEECH_API_KEY', 'ARK_API_KEY']);
});

test('a menu lists models by service: the connected first, then every other, those that come with OpenFilm first; a place shows its pick or the default', async () => {
  const { menuGroupsOf, shownPickOf } = await import('./models.ts');
  const p = (id: string, name: string, source: 'file' | null, models: { id: string; name: string }[]) => ({ id, name, verbs: ['tts'], models: { tts: models }, source });
  const state = {
    providers: [
      p('openfilm', 'OpenFilm', 'file', [{ id: 'elevenlabs/eleven_v4', name: 'ElevenLabs Eleven v4' }]),
      p('elevenlabs', 'ElevenLabs', null, [{ id: 'eleven_v4', name: 'Eleven v4' }]),
      p('cartesia', 'Cartesia', null, [{ id: 'sonic-3.6', name: 'Sonic 3.6' }]),
      p('inworld', 'Inworld', 'file', [{ id: 'inworld-tts-2', name: 'TTS-2' }]),
    ],
    defaults: { tts: { key: 'elevenlabs/eleven_v4', via: 'openfilm', model: 'elevenlabs/eleven_v4', chosen: true } },
  } as unknown as ProvidersState;
  const groups = menuGroupsOf(state, 'tts');
  assert.deepEqual(groups.connected.map((g) => g.id), ['openfilm', 'inworld'], 'OpenFilm\'s own first');
  assert.deepEqual(groups.waiting.map((g) => g.id), ['elevenlabs', 'cartesia'], 'not connected: what comes with OpenFilm, then the others (none is only in the Community)');
  assert.deepEqual(shownPickOf(state, 'tts', null), { via: 'openfilm', model: 'elevenlabs/eleven_v4', name: 'ElevenLabs Eleven v4', service: 'OpenFilm' });
  assert.deepEqual(shownPickOf(state, 'tts', { via: 'inworld' }), { via: 'inworld', model: 'inworld-tts-2', name: 'TTS-2', service: 'Inworld' }, 'a service named alone: its first model');
});
