/**
 * Going from one project to another: the address is the state (App.tsx), so anything in the page, a workbench of a
 * plugin's included, goes somewhere by changing the address and saying so (`popstate`, which the app listens for).
 * In an app with tabs (lib/host.ts `tabs`) a project is a tab of the app's, and the app is told instead.
 */
import { flushSync } from 'react-dom';
import { studioHost } from './host.ts';
import { api } from '../api';
import { prepareDocument } from './document-switch';

/**
 * `to` with this page's key in its address (the server puts it there): the address bar is what a person copies, and
 * with the key a copied address opens Studio in any browser on this machine, or in an agent's preview.
 */
export const keepKey = (to: string): string => {
  const key = new URLSearchParams(location.search).get('key');
  if (!key) return to;
  const at = new URL(to, location.origin);
  at.searchParams.set('key', key);
  return at.pathname + at.search;
};

/** Go to an address of the app's: kept in the history (or in the place of the one shown), and told to the app. */
export function go(to: string, replace = false): void {
  if (to !== location.pathname) (replace ? history.replaceState : history.pushState).call(history, null, '', keepKey(to));
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Show a project: here, or (with tabs) in its own tab. */
export function openProject(projectId: string): void {
  const tabs = studioHost?.tabs ?? null;
  if (tabs) tabs.open(projectId); else go(`/projects/${projectId}`);
}

/** Keep the existing workspace shell; only the document scope is replaced. */
let documentSwitch: Promise<void> | null = null;
export async function openDocument(projectId: string, isCurrent: () => boolean = () => true, superseded?: AbortSignal): Promise<void> {
  // A second tab click cannot race native identity, the route or preview ownership.
  while (documentSwitch) await documentSwitch.catch(() => {});
  const work = async () => {
    if (!isCurrent()) return;
    const timeout = AbortSignal.timeout(8000);
    const signal = superseded ? AbortSignal.any([timeout, superseded]) : timeout;
    const [read, files] = await Promise.all([api.read(projectId, signal), api.files(projectId, signal)]);
    if (!isCurrent()) return;
    if (studioHost?.tabs) {
      if (!studioHost.tabs.document) throw new Error('Restart the updated desktop app to switch timelines.');
      const result = await studioHost.tabs.document(projectId);
      if (!result.ok) throw new Error('Could not switch the timeline.');
    }
    // Once the native tab changes identity, the route must follow even if a later click is queued.
    prepareDocument(projectId, read, files);
    const workspace = history.state?.workspace ?? /^\/projects\/([\w-]+)/.exec(location.pathname)?.[1] ?? projectId;
    history.replaceState({ workspace }, '', keepKey(`/projects/${encodeURIComponent(projectId)}`));
    flushSync(() => window.dispatchEvent(new PopStateEvent('popstate')));
  };
  documentSwitch = work();
  try { await documentSwitch; } finally { documentSwitch = null; }
}

/** The project shown was deleted: its tab closes (with tabs), or back to the last project. */
export function leaveProject(): void {
  const tabs = studioHost?.tabs ?? null;
  if (tabs) tabs.report({ gone: true }); else go('/', true);
}
