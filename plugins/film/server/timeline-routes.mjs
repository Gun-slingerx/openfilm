// @ts-check
import { reserveTimelineIndex, attachDelivery, retireEmptyTimeline, conversationTimeline, conversationIndex, requireGroup, selectTimeline, readTimelines, createTimeline, updateTimeline, readTimeline, editTimeline, timelineRoot, timelineOwner, updateTimelineSettings } from './timelines.mjs';
import { openProject } from 'openfilm/plugin-server';
import { readProjectSettings } from './project-settings.mjs';
import { createHash } from 'node:crypto';
import { EditError } from './ops.mjs';

/** Explicit targets only; the ordinary film routes remain bound to the original film.html.
 * @param {import('openfilm/plugin-server').PluginStudio} studio
 * @param {(id: string) => unknown} [busy]
 * @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export function timelineRoutes(studio, busy = () => null) {
  const scope = async (/** @type {string} */ id) => timelineOwner((await studio.project(id)).path, true);
  const root = async (/** @type {string} */ id, /** @type {string} */ target) => {
    const owner = await scope(id);
    requireGroup(await readTimelines(owner.root), owner.id, target);
    return owner.root;
  };
  return {
    'POST /projects/:project/recycle-index': async ({ params, req }) => {
      const { release } = await studio.readJson(req);
      const owner = await scope(params.project);
      if (!release && busy(params.project)) throw new studio.HttpError(409, 'Project busy');
      return reserveTimelineIndex(owner.root, release);
    },
    'POST /projects/:project/prepare-import': async ({params,req}) => {
      const owner = await scope(params.project);
      const current = (await readTimelines(owner.root)).timelines.find(item => item.id === owner.id && !item.deleted);
      if (!current?.conversation) return {queued:false};
      const { files } = await studio.readJson(req);
      const { enqueueAnalysis } = await import('./edit-plan.mjs');
      enqueueAnalysis(await timelineRoot(owner.root, owner.id), files, createHash('sha256').update(current.conversation).digest('hex'));
      return {queued:true};
    },
    'POST /projects/:project/retire-empty-conversation': async ({ params, req }) => {
      const owner = await scope(params.project);
      const { conversation } = await studio.readJson(req);
      if (busy(params.project)) throw new studio.HttpError(409, 'Project busy');
      return retireEmptyTimeline(owner.root, conversation);
    },
    'POST /projects/:project/attach-delivery': async ({ params, req }) => {
      const { conversation, timeline, select } = await studio.readJson(req);
      return attachDelivery((await scope(params.project)).root, conversation, timeline, select === true);
    },
    'POST /projects/:project/conversation-document': async ({ params, req }) => {
      const owner = await scope(params.project);
      const { conversation } = await studio.readJson(req);
      const id = await conversationTimeline(owner.root, owner.id, conversation);
      return { project: await openProject(await timelineRoot(owner.root, id), { create: false }) };
    },
    'GET /projects/:project/timelines': async ({ params }) => {
      const owner = await scope(params.project);
      return { ...conversationIndex(await readTimelines(owner.root), owner.id), active: owner.id, owner: owner.root };
    },
    'POST /projects/:project/timelines': async ({ params, req }) => {
      const owner = await scope(params.project);
      const result = await createTimeline(owner.root, await studio.readJson(req), owner.id);
      return { ...conversationIndex(result, owner.id), created: result.created };
    },
    'PATCH /projects/:project/timelines/:timeline': async ({ params, req }) => {
      const at = await root(params.project, params.timeline);
      const change = await studio.readJson(req);
      if (change?.deleted === true) {
        const target = await openProject(await timelineRoot(at, params.timeline), { create: false });
        if (busy(target.id)) throw new studio.HttpError(409, '请先停止该时间线的导出任务，再删除时间线');
      }
      return conversationIndex(await updateTimeline(at, params.timeline, change), params.timeline);
    },
    'GET /projects/:project/timelines/:timeline/film': async ({ params }) => readTimeline(await root(params.project, params.timeline), params.timeline),
    'GET /projects/:project/timelines/:timeline/document': async ({ params }) => {
      const at = await root(params.project, params.timeline);
      return { project: await openProject(await timelineRoot(at, params.timeline), { create: false }) };
    },
    'POST /projects/:project/timelines/:timeline/open': async ({ params }) => {
      const owner = await scope(params.project);
      return { project: await openProject(await selectTimeline(owner.root, owner.id, params.timeline), { create: false }) };
    },
    'POST /projects/:project/timelines/:timeline/edit': async ({ params, req }) => {
      const at = await root(params.project, params.timeline);
      const { base, ops, undo } = await studio.readJson(req);
      if (typeof base !== 'string' || !Array.isArray(ops)) throw new studio.HttpError(400, 'Timeline edits require base and ops');
      try { return await editTimeline(at, params.timeline, base, ops, undo === true); }
      catch (e) {
        if (!(e instanceof EditError)) throw e;
        const now = await readTimeline(at, params.timeline);
        throw new studio.HttpError(e.kind === 'conflict' ? 409 : 422, e.message, { rev: now.rev, doc: now.doc });
      }
    },
    'GET /projects/:project/timelines/:timeline/settings': async ({ params }) => ({ settings: await readProjectSettings(await timelineRoot(await root(params.project, params.timeline), params.timeline)) }),
    'PATCH /projects/:project/timelines/:timeline/settings': async ({ params, req }) => ({ settings: await updateTimelineSettings(await root(params.project, params.timeline), params.timeline, await studio.readJson(req)) }),
  };
}
