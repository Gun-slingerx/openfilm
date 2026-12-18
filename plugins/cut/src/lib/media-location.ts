// Return live blocks, never cached offsets. Caption blocks point to their file via cue.src.
export function mediaLocations<T extends { startMs: number; src?: string | null; cue?: { src: string } | null }>(
  blocks: readonly T[],
  sources: readonly string[]
) {
  const wanted = new Set(sources);
  return blocks.filter(b => wanted.has(b.cue?.src ?? b.src ?? '')).sort((a, b) => a.startMs - b.startMs);
}
