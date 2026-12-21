const tools = ['prepare-timelines','list-timelines', 'inspect-timeline', 'bind-timeline', 'verify-timeline'];

export async function routeTimeline(args, run) {
  const session = process.env.CUTFLOW_TIMELINE_SESSION;
  const explicit = args[0] === '--binding';
  const binding = explicit ? args[1] : undefined;
  if (explicit) args.splice(0, 2);
  const action = args[0];
  const tool = tools.includes(action);
  if (!session && !explicit && !tool) return run();
  if (!session || !/^\d{1,5}:[a-f0-9-]{36}$/.test(session)) throw new Error('时间线工具仅在 CutFlow 桌面对话中可用。');
  const [port, secret] = session.split(':');
  async function call(request) {
    const response = await fetch('http://127.0.0.1:' + port + '/', {
      method: 'POST', redirect: 'error', headers: { authorization: 'Bearer ' + secret },
      body: JSON.stringify({ ...request, binding }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
  if (action === 'prepare-timelines') {
    if (explicit || args.length !== 3 || args[1] !== '--ids') throw Error('openfilm prepare-timelines --ids ID1,ID2');
    const {targets,lease,scope} = await call({action,ids:args[2].split(','),pid:process.pid});
    try {
      process.env.CUTFLOW_SCAN_SCOPE = scope;
      const {prepareBatch} = await import('./prepare-timelines.mjs');
      const results = await prepareBatch(targets);
      console.log(JSON.stringify(results));
      return results.every(item => item.ok) ? 0 : 1;
    } finally { await call({action:'release',lease}).catch(() => {}); }
  }
  if (tool) {
    const needsId = action === 'inspect-timeline' || action === 'bind-timeline';
    if (needsId ? args.length !== 3 || args[1] !== '--id' : args.length !== 1) {
      throw new Error('openfilm ' + action + (needsId ? ' --id ID' : ''));
    }
    console.log(JSON.stringify(await call({ action, id: args[2] })));
    return 0;
  }
  if (explicit && (!binding || !action)) throw new Error('openfilm --binding HANDLE COMMAND');
  const { cwd, lease, mode, scope, limit, localFailures } = await call({ action: 'acquire', pid: process.pid, command:action });
  if (mode) {
    process.env.CUTFLOW_SCAN_SCOPE = scope;
    process.env.CUTFLOW_EDIT_MODE = mode;
    process.env.CUTFLOW_EDIT_LIMIT = limit ? '1' : '0';
    process.env.CUTFLOW_LOCAL_FAILURES = String(localFailures ?? 0);
    delete process.env.CUTFLOW_PLAN_OUTCOME;
    delete process.env.CUTFLOW_PLAN_APPLIED;
  }
  try {
    process.chdir(cwd);
    return await run();
  } finally {
    await call({ action: 'release', lease, outcome:process.env.CUTFLOW_PLAN_OUTCOME, applied:process.env.CUTFLOW_PLAN_APPLIED === '1' }).catch(() => {});
  }
}
