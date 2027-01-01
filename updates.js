// 切换控制器不会替换已打开的页面。各窗口自行决定何时安全刷新。
export function watchUpdates(service, busy, reload) {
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
  return resume;
}
