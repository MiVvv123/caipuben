// 切换控制器不会替换已打开的页面。各窗口自行决定何时安全刷新。
export function watchUpdates(service, busy, reload, release) {
  let controller = service?.controller;
  let pending = false;
  let reloading = false;

  function resume() {
    if (!pending || reloading || busy()) return;
    reloading = true;
    reload();
  }

  service?.addEventListener('controllerchange', () => {
    const next = service.controller;
    if (!next || next === controller) return;
    if (controller) pending = true;
    controller = next;
    resume();
  });
  // 其他窗口可能在 HTML 返回后、本模块执行前已升级。
  if (controller) {
    service.addEventListener('message', event => {
      if (event.source === controller && event.data?.type === 'shell-version' && event.data.release !== release) {
        pending = true;
        resume();
      }
    });
    controller.postMessage({ type: 'shell-version' });
  }
  return resume;
}
