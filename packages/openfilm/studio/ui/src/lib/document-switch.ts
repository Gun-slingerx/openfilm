/** One prepared document, never a cache of live editors. */
import type { Listing, ProjectRead } from '../api';

let prepared: { id: string; read: ProjectRead; files: Listing } | null = null;
export function prepareDocument(id: string, read: ProjectRead, files: Listing): void { prepared = { id, read, files }; }
export function preparedDocument(id: string) { return prepared?.id === id ? prepared : null; }
export function clearPreparedDocument(id: string): void { if (prepared?.id === id) prepared = null; }
