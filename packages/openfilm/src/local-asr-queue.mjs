// Each ASR worker claims its own ticket before loading Whisper. The choosing
// marker makes simultaneous arrivals safe even when their ticket numbers tie.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

export async function waitForLocalAsr(onWait, dir = join(tmpdir(), 'openfilm-asr-' + (process.getuid?.() ?? 'user'))) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = process.pid;
  // One worker handles one recording. Clear any ticket from an earlier
  // incarnation of this PID before registering.
  for (const file of readdirSync(dir)) {
    if (file.startsWith(id + '-')) rmSync(join(dir, file), { force: true });
  }
  const prefix = id + '-' + randomUUID() + '-';
  let file = join(dir, prefix + 'choosing');
  writeFileSync(file, '', { flag: 'wx' });
  const cleanup = () => rmSync(file, { force: true });
  process.once('exit', cleanup);
  function peers() {
    const entries = [];
    for (const name of readdirSync(dir)) {
      const match = /^(\d+)-([a-f0-9-]+)-(choosing|\d+)$/.exec(name);
      if (!match || Number(match[1]) === id) continue;
      const pid = Number(match[1]);
      if (alive(pid)) entries.push({ pid, number: Number(match[3]) || 0 });
      else rmSync(join(dir, name), { force: true }); // the nonce survives PID reuse
    }
    return entries;
  }
  const number = 1 + Math.max(0, ...peers().map(peer => peer.number));
  const ready = join(dir, prefix + number);
  renameSync(file, ready);
  file = ready;
  let waiting = false;
  while (peers().some(peer => !peer.number || peer.number < number || (peer.number === number && peer.pid < id))) {
    if (!waiting) onWait();
    waiting = true;
    await delay(150);
  }
}
