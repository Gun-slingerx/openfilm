/** Project data follows the document, while the workspace shell survives a timeline switch.
 * A prefetched target is adopted synchronously; late responses may update only their own scope. */
import * as React from 'react';
import { api, ApiError, projectEvents, type Listing, type ProjectRead } from '@/api';
import { leaveProject } from '@/lib/navigate';
import { clearPreparedDocument, preparedDocument } from '@/lib/document-switch';

type ReadState = { of: string; loaded: ProjectRead | null; firstRead: ProjectRead | null; failure: string | null; rawListing: Listing | null; filesTick: number };
function initial(id: string): ReadState {
  const prepared = preparedDocument(id);
  return { of: id, loaded: prepared?.read ?? null, firstRead: prepared?.read ?? null, failure: null, rawListing: prepared?.files ?? null, filesTick: 0 };
}
export function useProjectRead(projectId: string) {
  const [stored, setStored] = React.useState(() => initial(projectId));
  const state = stored.of === projectId ? stored : initial(projectId);
  const scope = React.useMemo(() => ({ id: projectId, prepared: Boolean(preparedDocument(projectId)) }), [projectId]);
  const currentScope = React.useRef(scope);
  currentScope.current = scope;
  const filmReads = React.useRef(0);
  if (stored.of !== projectId) { filmReads.current++; setStored(state); }
  const change = React.useCallback((update: (s: ReadState) => ReadState) => {
    if (currentScope.current !== scope) return;
    setStored((s) => s.of === projectId ? update(s) : s);
  }, [projectId, scope]);
  const setLoaded = React.useCallback((next: React.SetStateAction<ProjectRead | null>) => change((s) => ({ ...s, loaded: typeof next === 'function' ? next(s.loaded) : next })), [change]);
  const setRawListing = React.useCallback((next: React.SetStateAction<Listing | null>) => change((s) => ({ ...s, rawListing: typeof next === 'function' ? next(s.rawListing) : next })), [change]);
  const listFiles = React.useCallback(() => api.files(projectId).then(setRawListing, () => {}), [projectId, setRawListing]);
  const readFilm = React.useCallback(() => { void api.read(projectId).then(setLoaded, () => {}); }, [projectId, setLoaded]);
  const adoptFilm = React.useCallback((latest: ProjectRead) => {
    if (currentScope.current !== scope || latest.project.id !== projectId) return;
    filmReads.current++;
    change((s) => ({ ...s, loaded: s.loaded?.doc ? s.loaded : latest, failure: null }));
  }, [projectId, change, scope]);
  React.useEffect(() => {
    let live = true;
    const first = filmReads.current;
    // The handoff already fetched film and files before changing native/route identity.
    if (scope.prepared) {
      clearPreparedDocument(projectId);
    } else {
      api.read(projectId, AbortSignal.timeout(8000)).then((loaded) => {
        if (live && first === filmReads.current) change((s) => ({ ...s, loaded, firstRead: loaded }));
      }, (error: Error) => {
        if (!live || first !== filmReads.current || currentScope.current !== scope) return;
        if (error instanceof ApiError && (error.status === 404 || error.status === 410)) leaveProject();
        else change((s) => ({ ...s, failure: error.message }));
      });
      void listFiles();
    }
    void api.opened(projectId).catch(() => {});
    const stop = projectEvents(projectId, (event) => {
      if (!live || currentScope.current !== scope) return;
      if (event.type === 'gone') { leaveProject(); return; }
      if (event.type === 'project') { setLoaded((l) => l ? { ...l, project: event.project } : l); return; }
      if (event.type !== 'files') return;
      void listFiles();
      change((s) => ({ ...s, filesTick: s.filesTick + 1 }));
    });
    return () => { live = false; stop(); };
  }, [projectId, listFiles, change, setLoaded, scope]);
  return { loaded: state.loaded, setLoaded, failure: state.failure, filesTick: state.filesTick, rawListing: state.rawListing, setRawListing, firstRead: state.firstRead, listFiles, readFilm, adoptFilm };
}
