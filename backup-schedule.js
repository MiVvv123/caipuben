const day = 24 * 60 * 60 * 1000;
const backoff = [30_000, 120_000, 600_000];

export function backupSchedule({ read, patch, upload, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer, running, activeGeneration, generation = 0;

  function clear() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }

  function schedule(dueAt) {
    clear();
    timer = setTimer(() => {
      timer = undefined;
      if (read().enabled) run();
    }, Math.max(0, dueAt - now()));
  }

  function start(launch = false) {
    clear();
    const { enabled, status, dueAt, lastSuccess } = read();
    if (!enabled || (running && activeGeneration === generation)) return;
    if (status === '失败' && !dueAt) {
      if (launch && lastSuccess && now() - lastSuccess >= day) {
        patch({ retries: 0 });
        schedule(now());
      }
      return;
    }
    if (status === '待备份' || status === '备份中' || status === '失败') {
      schedule(dueAt || now());
    } else {
      const hasSuccess = lastSuccess || status === '已成功';
      schedule(hasSuccess ? lastSuccess + day : now());
    }
  }

  function changed() {
    if (!read().enabled) return;
    const dueAt = now() + 60_000;
    patch({ status: '待备份', reason: '', retries: 0, dueAt });
    // 上传期间也先持久化，完成后再按原截止时间调度。
    if (!running || activeGeneration !== generation) schedule(dueAt);
  }

  async function attempt(version, retries) {
    patch({ status: '备份中', reason: '', dueAt: 0, retries });
    try {
      await upload();
    } catch (error) {
      if (version !== generation || read().status === '待备份') return;
      const retry = read().enabled && !error.noRetry && retries < backoff.length;
      patch({ status: '失败', reason: error.message, retries: retry ? retries + 1 : retries,
        dueAt: retry ? now() + backoff[retries] : 0 });
      return;
    }
    if (version !== generation) return;
    const lastSuccess = now();
    if (read().status === '待备份') patch({ lastSuccess });
    else patch({ status: '已成功', lastSuccess, reason: '', dueAt: 0, retries: 0 });
  }

  function run(manual = false) {
    clear();
    const version = generation;
    if (running) {
      if (activeGeneration === version && read().status === '备份中') return running;
      return running.then(() => {
        if (version !== generation) return;
        // 等旧配置的上传结束期间，新修改可能已推迟自动备份。
        if (!manual && (!read().enabled || read().dueAt > now())) return;
        return run(manual);
      });
    }
    activeGeneration = version;
    running = attempt(version, manual ? 0 : read().retries || 0).finally(() => {
      running = undefined;
      if (version === generation) start();
    });
    return running;
  }

  function cancel() {
    generation++;
    clear();
  }

  return { start, changed, manual: () => run(true), cancel };
}
