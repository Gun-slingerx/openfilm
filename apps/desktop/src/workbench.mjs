import { createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createWriteStream, existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { mkdir, open, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bindDeliverySkill, deliverySkills, packageOrder } from './workbench-skills.mjs';

const endpoint = 'https://client.heisedelu.cn/api/mini/v1/agent';
export function storageUrl(input) {
  const url = new URL(input);
  if (
    url.origin !== 'https://cutflow-public-assets-20261105.oss-cn-heyuan.aliyuncs.com' ||
    // Mini uploads may retain the .parts2 or .parts4 layout marker after OSS merges the file.
    // OSS signs both literal and percent-encoded separators. Validate the key without rewriting the URL.
    url.username ||
    url.password ||
    url.hash ||
    !/^\/editing\/v1\/[a-f0-9]{32}\/[a-f0-9]{32}(?:\.parts[24])?\.(?:mp4|mov|m4v|jpg|jpeg|png|webp)$/.test(
      decodeURIComponent(url.pathname)
    )
  )
    throw Error('storage');
  return url;
}
export function signed(session, payload, ts) {
  const body = JSON.stringify({
    ...payload,
    key: session.key,
    protocol: 2,
    ts,
  });
  const sig = sign(null, Buffer.from(body), createPrivateKey(session.secret)).toString('base64');
  return {
    body,
    headers: { 'Content-Type': 'application/json', 'X-CF-Signature': sig },
  };
}
async function upload(file, hash, call, signal) {
  const size = (await stat(file)).size;
  const { chunk } = await call('init', { size, hash });
  if (chunk !== 1048576) throw Error('upload');
  const fd = await open(file, 'r');
  try {
    let offset = 0,
      start = 1;
    while (offset < size) {
      const { urls } = await call('parts', { start });
      if (!urls.length) throw Error('parts');
      for (const url of urls) {
        const body = Buffer.alloc(Math.min(chunk, size - offset));
        if ((await fd.read(body, 0, body.length, offset)).bytesRead !== body.length) throw Error('read');
        const result = await fetch(storageUrl(url), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body,
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
        });
        if (!result.ok) throw Error('put');
        offset += body.length;
        start++;
      }
    }
    await call('finish');
  } finally {
    await fd.close();
  }
}
// Only expose display labels and IDs. Credentials stay in the agent runtime.
export function packagingChoices(agents) {
  return agents.flatMap(({ id, status, name, catalog, byok }) => {
    if (status !== 'ready' || !['codex', 'claude', 'deepseek', 'byok', 'openfilm'].includes(id)) return [];
    const label = id === 'byok' ? '自有密钥' : name;
    const choices = id === 'byok' || id === 'openfilm' ? [] : [{ id, agent: id, label: label + ' · 默认模型' }];
    for (const model of catalog?.models?.length ? catalog.models : byok?.models ?? []) {
      if (model.shown !== false && model.id) choices.push({
        id: id + ':' + model.id, agent: id, model: model.id, label: label + ' · ' + model.name,
      });
    }
    return choices;
  });
}

export function createWorkbench({ dir, storage, agents = () => [{id:'codex', status:'ready', name:'Codex'}], agentOptions, confirm, openOrder, prepareProject, Session, render, env = process.env }) {
  const file = join(dir, 'workbench-key.bin');
  let catalog = [], catalogAt = 0;
  let session,
    enabled = false,
    busy = false,
    status = '未链接',
    controller,
    last = 0,
    chain = Promise.resolve();
  const choices = () => packagingChoices(agents());
  const selected = () => session?.packageAI ?? 'codex';
  const save = (autoPackage = session.autoPackage === true, packageAI = selected()) => {
    writeFileSync(file + '.tmp', storage.encryptString(JSON.stringify({ ...session, enabled, autoPackage, packageAI })), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    session.autoPackage = autoPackage;
    session.packageAI = packageAI;
  };
  const stop = () => {
    enabled = false;
    controller?.abort();
    status = '已暂停';
  };
  const api = (action, data = {}) => {
    const current = session;
    const run = async () => {
      if (session !== current || (!enabled && !['unlink', 'offline'].includes(action))) throw Error('paused');
      const options = signed(current, { action, ...data }, (last = Math.max(Date.now(), last + 1)));
      const r = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        ...options,
        signal: AbortSignal.timeout(30000),
      });
      if (r.status === 403) throw Error('denied');
      const result = await r.json();
      if (!r.ok || !result.ok || result.data.paused) throw Error(result.data?.paused ? 'paused' : 'network');
      return result.data;
    };
    const request = chain.then(run);
    chain = request.catch(() => {});
    return request;
  };
  async function work({ job, notes, companyName }, signal, target) {
    if (!/^[a-f0-9]{32}$/.test(job.project)) throw Error('project');
    const root = join(dir, 'Delivery', job.project);
    const call = (action, payload = {}) => api(action, { id: job.id, attempt: job.attempt, ...payload });
    const timer = setInterval(() => call('beat').catch(() => controller.abort()), 25000);
    let failure = 'PROJECT_FAILED · 无法准备剪辑工程';
    let index = 0;
    try {
      const { assemble, renderJob, fingerprint } = await import('./workbench-film.mjs');
      if (job.state === 'modifying') {
        if (job.directOpen !== true && !(await confirm('打开订单工程进行修改？', companyName + ' · ' + (job.note || job.project))))
          throw Error('cancel');
        signal.throwIfAborted();
        await call('beat');
        failure = 'OPEN_FAILED · 无法打开订单工程';
        await openOrder(job);
        return await call('opened');
      }
      if (job.state === 'editing') {
        await mkdir(join(dir, 'Delivery'), { recursive: true });
        await mkdir(root);
        if (job.style.skill) {
          failure = 'SERVER_UPDATE · 请先升级工作台，已阻止未校验的包装任务';
          if (job.packageProtocol !== 1) throw Error('protocol');
          failure = 'AI_DISABLED · 本机未启用自动包装，请在设置 → 自动化中开启并配置 AI 自动包装';
          if (!target) throw Error('disabled');
          await bindDeliverySkill(root, job.style.skill, env);
        }
        await call('beat', { stage: 'downloading' });
        const clips = [];
        for (const [position, asset] of job.files.entries()) {
          index = position + 1;
          failure = 'ASSET_SOURCE_FAILED · 无法获取素材信息';
          const a = await call('source', { asset });
          if (
            !['mp4', 'mov', 'm4v', 'jpg', 'jpeg', 'png', 'webp'].includes(a.ext) ||
            !['video', 'image', 'reference'].includes(a.kind)
          )
            throw Error('source');
          const name = a.kind + '-' + position + '.' + a.ext;
          failure = 'ASSET_URL_INVALID · 素材下载地址格式不兼容';
          const url = storageUrl(a.url);
          failure = 'ASSET_DOWNLOAD_FAILED · 素材下载失败';
          const res = await fetch(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(1800000)]),
            redirect: 'error',
          });
          if (!res.ok) {
            failure += '（HTTP ' + res.status + '）';
            await res.body?.cancel();
            throw Error('source');
          }
          if (Number(res.headers.get('content-length')) !== a.size) {
            failure = 'ASSET_SIZE_MISMATCH · 素材大小与订单不符';
            await res.body?.cancel();
            throw Error('incomplete');
          }
          await pipeline(res.body, createWriteStream(join(root, name), { flags: 'wx' }), { signal });
          if ((await stat(join(root, name))).size !== a.size) throw Error('incomplete');
          if (a.kind === 'video') clips.push(name);
        }
        index = 0;
        failure = 'EDIT_FAILED · 视频剪辑失败，请检查媒体格式和 FFmpeg';
        await call('beat', { stage: 'assembling' });
        const skill = job.style.skill;
        const preset = skill ? skill.title + ' · ' + skill.uid + ' · ' + skill.digest.slice(0, 8) : job.style.preset;
        await writeFile(join(root, '剪辑要求.txt'), [job.style.name, preset, notes].join('\n'), {
          flag: 'wx',
        });
        await assemble(root, clips, job.style, signal, env);
        if (skill) {
          failure = 'AI_FAILED · 自动包装未完成，请检查所选智能体登录、额度与 Skill';
          await call('beat', { stage: 'packaging' });
          const before = await fingerprint(root);
          if (!choices().some(c => c.id === target.id)) throw Error('agent-unavailable');
          const options = await agentOptions?.(target.agent);
          await packageOrder(root, skill, env, signal, dir, Session, target, options);
          signal.throwIfAborted();
          const after = await fingerprint(root);
          await call('beat', { stage: 'rendering', before, after, digest: skill.digest });
        } else {
          await call('beat', { stage: 'rendering' });
        }
      }
      if (job.state === 'exporting' && !job.approved) throw Error('revision');
      failure = 'PROJECT_FAILED · 无法载入订单时间线';
      const document = prepareProject ? await prepareProject(job) : root;
      failure = 'RENDER_FAILED · 视频渲染失败';
      await (render || renderJob)(
        document,
        job.state === 'exporting' ? job.approved : null,
        signal,
        (path, hash) => {
          failure = 'UPLOAD_FAILED · ' + (job.state === 'exporting' ? '成片' : '审片视频') + '上传失败';
          return upload(path, hash, call, signal);
        },
        env
      );
    } catch (e) {
      await call('fail', {
        reason: e.message === 'revision' ? 'revision' : 'execution',
        error:
          e.message === 'unchanged-or-invalid-film'
            ? 'AI_NO_EDIT · 未检测到有效剪辑，请检查包装 Skill，已阻止送审'
            : e.message === 'package-incomplete'
            ? 'AI_INCOMPLETE · AI 未确认完成包装，已阻止送审'
            : e.name === 'TimeoutError'
            ? 'TIMEOUT · ' + failure
            : e.message === 'skill-unavailable'
            ? 'SKILL_UNAVAILABLE · 本机 Skill 版本已变化，请刷新目录并检查绑定'
            : e.message === 'revision'
            ? '工程内容变化，请重新审片'
            : e.message === 'cancel'
            ? '本机取消打开'
            : signal.aborted
            ? 'TASK_INTERRUPTED · 任务已停止或与工作台失去连接'
            : ['ENOSPC', 'EACCES', 'EROFS'].includes(e.code)
            ? 'LOCAL_WRITE_FAILED · 请检查本机磁盘空间与工程目录权限'
            : (index ? '第 ' + index + ' 个素材 · ' : '') +
              (e.message === 'incomplete' ? 'ASSET_SIZE_MISMATCH · 素材下载不完整' : failure),
      });
      throw e;
    } finally {
      clearInterval(timer);
    }
  }
  async function tick() {
    if (busy || !enabled) return;
    busy = true;
    controller = new AbortController();
    try {
      if (!session.account) {
        const { code, expires } = session;
        if (Date.now() > expires) {
          stop();
          status = '配对码已过期';
          return;
        }
        const info = await api('pair', { code });
        if (info.wait || !enabled) return;
        if (
          !(await confirm(
            '链接抖音工作台并允许派单和导出？',
            'client.heisedelu.cn · ' +
              info.name +
              '\n本机可接收该账号有素材权限的多家公司订单，权限随工作台授权变化。素材与工程保存在本机。' +
              '\n工作台会向这些公司同步已启用的 Skill 名称、简介和版本信息，供管理员为出镜 IP 指定剪辑包装。'
          )) ||
          !enabled ||
          Date.now() > expires
        ) {
          stop();
          return;
        }
        if (info.protocol !== 2) throw Error('protocol');
        try {
          status = '正在测试本机剪辑与渲染';
          const { selfTest } = await import('./workbench-film.mjs');
          await selfTest(dir, controller.signal, env);
          if (!enabled || Date.now() > expires) throw Error('expired');
          const result = await api('confirm', { name: hostname().slice(0, 60), code });
          if (result.wait) throw Error('expired');
        } catch (e) {
          session = null;
          stop();
          status = '配对或试剪失败，请检查授权和渲染环境';
          throw e;
        }
        session.account = info.name;
        delete session.code;
        save();
      }
      if (Date.now() - catalogAt > 30000) {
        catalog = deliverySkills(env);
        catalogAt = Date.now();
      }
      // Keep the permission snapshot for the order accepted by this poll.
      const target = session.autoPackage && choices().find(c => c.id === selected());
      const autoPackage = Boolean(target);
      const res = await api('poll', { skills: catalog, autoPackage });
      if (!enabled) return;
      if (res.job) {
        status = '处理中 · ' + res.companyName + ' · ' + res.job.project.slice(0, 8);
        await work(res, controller.signal, target);
      }
      status = '在线 · 等待任务';
    } catch (e) {
      if (enabled)
        status =
          e.message === 'denied'
            ? '授权失效或任务已撤销'
            : e.message === 'paused'
            ? '后台已暂停'
            : '连接或执行异常，稍后重试';
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(() => void tick(), 8000);
  timer.unref();
  if (existsSync(file)) {
    try {
      session = JSON.parse(storage.decryptString(readFileSync(file)));
      if (!session.account || session.co) {
        session = null;
        throw Error('legacy');
      }
      enabled = session.enabled;
      status = enabled ? '连接中' : '已暂停';
    } catch {
      status = '旧版配对或密钥不可用，请解绑后重新链接工作台';
    }
  }
  return async (command) => {
    if (typeof command === 'string' && command.startsWith('package-ai:')) {
      const id = command.slice('package-ai:'.length);
      if (!session?.account || !choices().some(c => c.id === id)) throw Error('包装模型不可用');
      save(session.autoPackage === true, id);
    }
    if (command === 'package-on' || command === 'package-off') {
      if (!session?.account) throw Error('请先链接工作台');
      if (command === 'package-on' && !choices().some(c => c.id === selected())) throw Error('包装模型不可用');
      save(command === 'package-on');
    }
    if (command === 'off') {
      stop();
      if (session?.account) {
        save();
        void api('offline').catch(() => {});
      } else session = null;
    }
    if (command === 'unlink') {
      if (!(await confirm('解除本机链接？', '解绑后请在工作台核对设备授权。已保存的本地工程不会被删除。')))
        return { enabled, status };
      stop();
      if (session?.account) await api('unlink').catch(() => {});
      session = null;
      rmSync(file, { force: true });
      status = '本机已解绑，请核对后台授权';
    }
    if (command === 'on' && !enabled && !busy) {
      if (!storage.isEncryptionAvailable() || storage.getSelectedStorageBackend?.() === 'basic_text')
        throw Error('无法安全保存密钥');
      if (!session?.account) {
        if (existsSync(file)) throw Error('请先解绑');
        for (const cmd of ['ffmpeg', 'ffprobe'])
          await promisify(execFile)(cmd, ['-version'], { timeout: 5000, env });
        await import('./workbench-film.mjs');
        const { privateKey, publicKey } = generateKeyPairSync('ed25519');
        session = {
          secret: privateKey.export({ type: 'pkcs8', format: 'pem' }),
          key: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'),
          code: randomBytes(8).toString('hex').toUpperCase(),
          expires: Date.now() + 300000,
        };
      }
      enabled = true;
      status = session.account ? '连接中' : '请在后台添加设备';
      if (session.account) save();
      void tick();
    }
    return {
      enabled,
      busy,
      status,
      autoPackage: session?.autoPackage === true,
      packageAI: selected(),
      ...(command === 'automation' ? { choices: choices() } : {}),
      linked: existsSync(file),
      account: session?.account,
      code: enabled ? session?.code : undefined,
    };
  };
}
