import { backupSchedule } from './backup-schedule.js';
import { github, validateTarget } from './github.js';
import { uploadSnapshot } from './upload.js';
import { restoreSnapshot } from './restore.js';

const key = 'caipuben.backup';
const defaults = { owner: '', repo: '', token: '', enabled: false, status: '未备份', reason: '', lastSuccess: 0 };

export function backupService(recipes, environment = globalThis) {
  const listeners = new Set();
  let controller = new AbortController();
  let state = load();
  let restoring = false;
  let changedWhilePaused = false;

  function load() {
    try {
      return { ...defaults, ...JSON.parse(environment.localStorage.getItem(key)) };
    } catch {
      return { ...defaults };
    }
  }

  function write(next, required = false) {
    try {
      environment.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      if (required) throw Error('无法保存备份设置，请检查浏览器存储权限和空间。');
    }
    state = next;
    for (const listener of listeners) listener();
  }
  const read = () => ({ ...state });
  const patch = values => write({ ...state, ...values });
  const client = () => github(state, { fetch: environment.fetch, signal: controller.signal });
  const schedule = backupSchedule({ read, patch, upload });

  function exclusive(run) {
    const locks = environment.navigator?.locks;
    return locks ? locks.request(key, run) : run();
  }

  async function upload() {
    const { signal } = controller;
    const run = async () => {
      if (signal.aborted || restoring) return;
      const api = client();
      const snapshot = await recipes.snapshot();
      const checkpoint = await uploadSnapshot(api, snapshot, state.checkpoint, pending => {
        if (!signal.aborted) patch({ pending });
      }, state.pending);
      if (!signal.aborted) patch({ checkpoint, pending: null });
    };
    return exclusive(run);
  }

  function cancel() {
    schedule.cancel();
    controller.abort();
    controller = new AbortController();
  }

  async function restore(target, confirm) {
    validateTarget(target);
    if (restoring) throw Error('正在恢复，请稍候。');
    restoring = true;
    changedWhilePaused = false;
    cancel();
    const { signal } = controller;
    let done = false;
    try {
      const run = async () => {
        const api = github(target, { fetch: environment.fetch, signal });
        const approve = message => !signal.aborted && !changedWhilePaused && confirm(message);
        // 先以停用状态预留完整设置空间。事务失败时还原旧设置；异常退出也不会上传半成品。
        const prepare = checkpoint => {
          const original = state;
          write({ ...defaults, ...target, enabled: false, checkpoint, status: '恢复中', lastSuccess: Date.now() }, true);
          return () => write(original, true);
        };
        const checkpoint = await restoreSnapshot(api, recipes, approve, undefined, prepare);
        if (!checkpoint) return false;
        done = true;
        write({ ...defaults, ...target, checkpoint, lastSuccess: Date.now(), status: '已成功' });
        return true;
      };
      return await exclusive(run);
    } finally {
      restoring = false;
      if (changedWhilePaused) schedule.changed();
      else if (!done) schedule.start();
    }
  }

  function configure({ owner, repo, token, enabled }) {
    const target = { owner, repo, token, enabled };
    validateTarget(target);
    const same = owner === state.owner && repo === state.repo;
    if (same && token === state.token && enabled === state.enabled) return;
    const next = { ...defaults, ...target };
    if (same) {
      Object.assign(next, { checkpoint: state.checkpoint, pending: state.pending, lastSuccess: state.lastSuccess });
      if (enabled && state.enabled && state.status === '待备份') {
        Object.assign(next, { status: '待备份', dueAt: state.dueAt });
      }
    }
    write(next, true);
    cancel();
    if (enabled && same && next.status !== '待备份') schedule.changed();
    else schedule.start();
  }

  function clear() {
    const { owner, repo, checkpoint, pending, lastSuccess } = state;
    const next = { ...defaults, owner, repo, checkpoint, pending, lastSuccess };
    try {
      environment.localStorage.removeItem(key);
    } catch {
      throw Error('无法清除令牌，请检查浏览器存储权限。');
    }
    cancel();
    write(next);
  }

  environment.window?.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    const next = load();
    if (next.owner !== state.owner || next.repo !== state.repo || next.token !== state.token || next.enabled !== state.enabled) cancel();
    state = next;
    for (const listener of listeners) listener();
    if (!restoring && state.status !== '备份中') schedule.start();
  });
  schedule.start(true);
  return {
    read, configure, clear, test: (target = state) => github(target, { fetch: environment.fetch }).connect(),
    restore,
    manual: () => { if (!restoring) return schedule.manual(); },
    changed: () => {
      if (restoring) changedWhilePaused = true;
      else schedule.changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
