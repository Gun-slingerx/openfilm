// @ts-check
import { readTimelines, createTimeline, updateTimeline, readTimeline, editTimeline, timelineRoot, timelineOwner, updateTimelineSettings } from './timelines.mjs';
import { openProject } from 'openfilm/plugin-server';
import { readProjectSettings } from './project-settings.mjs';
import { EditError } from './ops.mjs';

/** Explicit targets only; the ordinary film routes remain bound to the original film.html.
 * @param {import('openfilm/plugin-server').PluginStudio} studio
 * @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export function timelineRoutes(studio) {
  const scope = async (/** @type {string} */ id) => timelineOwner((await studio.project(id)).path, true);
  const root = async (/** @type {string} */ id) => (await scope(id)).root;
  return {
    'GET /projects/:project/timelines': async ({ params }) => {
      const owner = await scope(params.project);
      return { ...(await readTimelines(owner.root)), active: owner.id, owner: owner.root };
    },
    'POST /projects/:project/timelines': async ({ params, req }) => createTimeline(await root(params.project), await studio.readJson(req)),
    'PATCH /projects/:project/timelines/:timeline': async ({ params, req }) => updateTimeline(await root(params.project), params.timeline, await studio.readJson(req)),
    'GET /projects/:project/timelines/:timeline/film': async ({ params }) => readTimeline(await root(params.project), params.timeline),
    'POST /projects/:project/timelines/:timeline/open': async ({ params }) => ({ project: await openProject(await timelineRoot(await root(params.project), params.timeline), { create: false }) }),
    'POST /projects/:project/timelines/:timeline/edit': async ({ params, req }) => {
      const at = await root(params.project);
      const { base, ops, undo } = await studio.readJson(req);
      if (typeof base !== 'string' || !Array.isArray(ops)) throw new studio.HttpError(400, 'Timeline edits require base and ops');
      try { return await editTimeline(at, params.timeline, base, ops, undo === true); }
      catch (e) {
        if (!(e instanceof EditError)) throw e;
        const now = await readTimeline(at, params.timeline);
        throw new studio.HttpError(e.kind === 'conflict' ? 409 : 422, e.message, { rev: now.rev, doc: now.doc });
      }
    },
    'GET /projects/:project/timelines/:timeline/settings': async ({ params }) => ({ settings: await readProjectSettings(await timelineRoot(await root(params.project), params.timeline)) }),
    'PATCH /projects/:project/timelines/:timeline/settings': async ({ params, req }) => ({ settings: await updateTimelineSettings(await root(params.project), params.timeline, await studio.readJson(req)) }),
  };
}
