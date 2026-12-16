const tools = ['list-timelines', 'inspect-timeline', 'bind-timeline', 'verify-timeline'];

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
  if (tool) {
    const needsId = action === 'inspect-timeline' || action === 'bind-timeline';
    if (needsId ? args.length !== 3 || args[1] !== '--id' : args.length !== 1) {
      throw new Error('openfilm ' + action + (needsId ? ' --id ID' : ''));
    }
    console.log(JSON.stringify(await call({ action, id: args[2] })));
    return 0;
  }
  if (explicit && (!binding || !action)) throw new Error('openfilm --binding HANDLE COMMAND');
  const { cwd, lease } = await call({ action: 'acquire', pid: process.pid });
  try {
    process.chdir(cwd);
    return await run();
  } finally {
    await call({ action: 'release', lease }).catch(() => {});
  }
}
