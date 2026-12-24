import { useEffect, useState } from 'react';

export function visibleInSidebar(project: { missing: boolean; offSidebar?: boolean }) {
  return !project.missing && !project.offSidebar;
}

// Each desktop tab has its own window. Send only an invalidation after a successful
// mutation; Studio remains authoritative for the actual list and file locations.
const changed = 'openfilm.sidebar.projects.changed';
export function projectListChanged<T>(result: T): T {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(changed));
    try { localStorage.setItem(changed, crypto.randomUUID()); } catch { /* refresh on return */ }
  }
  return result;
}

export function useProjectListRevision(active = true) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    const refresh = () => setRevision(n => n + 1);
    const otherTab = (event: StorageEvent) => { if (event.key === changed) refresh(); };
    const shown = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener(changed, refresh);
    window.addEventListener('storage', otherTab);
    document.addEventListener('visibilitychange', shown);
    return () => {
      window.removeEventListener(changed, refresh);
      window.removeEventListener('storage', otherTab);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [active]);
  return revision;
}
