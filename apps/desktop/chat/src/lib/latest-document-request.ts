/** Serialize document ownership changes, but discard superseded requests before they run. */
export function latestDocumentRequest() {
  let sequence = 0;
  let tail = Promise.resolve();
  let controller: AbortController | null = null;
  return {
    run(work: (current: () => boolean, signal: AbortSignal) => Promise<void>, ready: () => void, failed: (error: Error) => void) {
      const mine = ++sequence;
      controller?.abort();
      const own = controller = new AbortController();
      const current = () => mine === sequence;
      tail = tail.then(async () => {
        if (!current()) return;
        await work(current, own.signal);
        if (current()) ready();
      }).catch((error: Error) => { if (current()) failed(error); });
      return tail;
    },
    dispose() { sequence++; controller?.abort(); },
  };
}
