/** One prepared document and one still-image handoff, never a cache of live editors. */
import type { Listing, ProjectRead } from '../api';

let prepared: { id: string; read: ProjectRead; files: Listing } | null = null;
export function prepareDocument(id: string, read: ProjectRead, files: Listing): void { prepared = { id, read, files }; }
export function preparedDocument(id: string) { return prepared?.id === id ? prepared : null; }
export function clearPreparedDocument(id: string): void { if (prepared?.id === id) prepared = null; }

let pending: { id: string; done: () => void } | null = null;
/** Sent only when the target's first picture has actually drawn (or its error is visible). */
export function documentShown(id: string): void { if (pending?.id === id) pending.done(); }

export async function presentDocument(id: string, commit: () => void, superseded?: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  let stopWaiting = () => {};
  const ready = new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); if (pending?.id === id) pending = null; resolve(); };
    pending = { id, done };
    stopWaiting = done;
    // Broken/unsupported previews cannot hold input forever. Their normal error UI remains visible.
    timer = setTimeout(done, 3500);
  });
  superseded?.addEventListener('abort', stopWaiting, { once: true });
  if (superseded?.aborted) stopWaiting();
  document.documentElement.dataset.documentSwitch = 'true';
  try {
    if (document.startViewTransition) {
      // The compositor retains pixels, not a second playing iframe. No cross-fade,
      // no duplicate player, and the old editor is released during the commit.
      const transition = document.startViewTransition(commit);
      const finished = transition.finished.catch(() => {});
      // Keep an explicit old-picture layer while the target paints; do not suspend
      // rendering in the update callback (the target iframe needs rendering too).
      await transition.ready.catch(() => {});
      await transition.updateCallbackDone;
      await ready;
      transition.skipTransition();
      await finished;
    } else {
      commit(); await ready;
    }
  } finally {
    superseded?.removeEventListener('abort', stopWaiting);
    documentShown(id);
    delete document.documentElement.dataset.documentSwitch;
    clearPreparedDocument(id);
  }
}
