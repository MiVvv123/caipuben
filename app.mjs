import { route } from './route.mjs';

const main = document.querySelector('main');
function render() {
  const hash = location.hash;
  const { title } = route(hash);
  const home = title === '首页';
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
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => console.warn('离线缓存注册失败'));
}
