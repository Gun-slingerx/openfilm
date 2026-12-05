/** Small, in-memory snapshots. A snapshot is usable only after the server validates its full representation. */
export function validatedReadCache(maxEntries = 6, maxBytes = 16 * 1024 * 1024) {
  type Entry = { tag: string; value: unknown; bytes: number };
  const entries = new Map<string, Entry>();
  const pending = new Map<string, symbol>();
  let generation = 0;
  return {
    invalidate() { generation++; },
    clear() { generation++; entries.clear(); },
    async read<T>(key: string, load: (tag?: string) => Promise<Response>, failure: (response: Response, body: Record<string, unknown>) => Error): Promise<T> {
      const previous = entries.get(key);
      const token = Symbol(key), epoch = generation;
      pending.set(key, token);
      try {
        const response = await load(previous?.tag);
        let entry: Entry;
        if (response.status === 304 && previous) entry = previous;
        else {
          const text = await response.text();
          let value;
          try { value = JSON.parse(text); } catch { throw new Error('Studio returned an invalid document.'); }
          if (!response.ok) throw failure(response, value);
          entry = { tag: response.headers.get('etag') ?? '', value, bytes: text.length * 2 };
        }
        // A save or a newer read must not let a late response repopulate an old cache.
        if (generation === epoch && pending.get(key) === token) {
          entries.delete(key);
          if (entry.tag && entry.bytes <= maxBytes) entries.set(key, entry);
          let bytes = [...entries.values()].reduce((total, item) => total + item.bytes, 0);
          while (entries.size > maxEntries || bytes > maxBytes) {
            const oldest = entries.keys().next().value!;
            bytes -= entries.get(oldest)!.bytes; entries.delete(oldest);
          }
        }
        // Editors may mutate their local copy; that must never alter a cached snapshot.
        return structuredClone(entry.value) as T;
      } finally { if (pending.get(key) === token) pending.delete(key); }
    },
  };
}
