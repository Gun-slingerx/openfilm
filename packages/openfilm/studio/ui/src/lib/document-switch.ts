/** One prepared document and one still-image handoff, never a cache of live editors. */
import type { Listing, ProjectRead } from '../api';

let prepared: { id: string; read: ProjectRead; files: Listing } | null = null;
export function prepareDocument(id: string, read: ProjectRead, files: Listing): void { prepared = { id, read, files }; }
export function preparedDocument(id: string) { return prepared?.id === id ? prepared : null; }
export function clearPreparedDocument(id: string): void { if (prepared?.id === id) prepared = null; }

let pending: { id: string; done: () => void } | null = null;
/** Sent only when the target's first picture has actually drawn (or its error is visible). */
export function documentShown(id: string): void { if (pending?.id === id) pending.done(); }

export async function presentDocument(id: string, commit: () => void): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const ready = new Promise<void>((resolve) => {
    const done = () => { console.log("SW done", id, performance.now()); clearTimeout(timer); if (pending?.id === id) pending = null; resolve(); };
    pending = { id, done };
    // Broken/unsupported previews cannot hold input forever. Their normal error UI remains visible.
    timer = setTimeout(done, 3500);
  });
  document.documentElement.dataset.documentSwitch = 'true';
  try {
    if (document.startViewTransition) {
      // The compositor retains pixels, not a second playing iframe. No cross-fade,
      // no duplicate player, and the old editor is released during the commit.
      const transition = document.startViewTransition(commit);
      // Keep an explicit old-picture layer while the target paints; do not suspend
      // rendering in the update callback (the target iframe needs rendering too).
      await transition.ready.catch((e) => { console.log("SW ready error", String(e)); });
      console.log("SW ready", id, performance.now());
      await transition.updateCallbackDone;
      await ready;
      transition.skipTransition();
      await transition.finished.catch(() => {});
    } else {
      commit(); await ready;
    }
  } finally {
    documentShown(id);
    delete document.documentElement.dataset.documentSwitch;
    clearPreparedDocument(id);
  }
}
