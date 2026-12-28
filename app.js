import { route } from './route.js';

const main = document.querySelector('main');
function render() {
  const hash = location.hash;
  const { title, home } = route(hash);
  const template = home ? 'home' : hash === '#/me' ? 'me' : 'pending';
  main.replaceChildren(document.getElementById(template).content.cloneNode(true));
  if (template === 'pending') main.querySelector('h1').textContent = title;
  document.title = home ? '菜谱本' : `${title} · 菜谱本`;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === (home ? '#/' : hash)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', render);
render();
async function prepareOffline() {
  const service = navigator.serviceWorker;
  if (!service) return;
  if (service.controller?.scriptURL === new URL('./sw.js', location.href).href) {
    await service.register('./sw.js').catch(() => console.warn('离线缓存更新失败'));
    return;
  }
  const status = document.getElementById('offline');
  const failed = '离线准备失败，请联网刷新重试';
  status.textContent = '正在准备离线使用…';
  try {
    const registration = await service.register('./sw.js');
    const worker = registration.active || registration.waiting || registration.installing;
    function update() {
      if (worker.state === 'activated' || worker.state === 'redundant') {
        status.textContent = worker.state === 'activated' ? '已可离线使用' : failed;
        worker.removeEventListener('statechange', update);
      }
    }
    worker.addEventListener('statechange', update);
    update();
  } catch {
    status.textContent = failed;
  }
}
prepareOffline();
