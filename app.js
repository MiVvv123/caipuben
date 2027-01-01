import { recipePath, route } from './route.js';
import { indexedRecipes, recipeName } from './recipes.js';
import { watchUpdates } from './updates.js';
import { tags } from './fields.js';
import { editFields, showFields } from './recipe-view.js';
import { showNotes } from './note-view.js';
import { editPhotos, showGallery } from './photo-view.js';
import { PhotoConflict } from './photos.js';
import { browseHome, resetFilters } from './home.js';
import { chooseDishes, receipt, showHistory } from './order-view.js';
import { backupService } from './backup.js';
import { showBackup } from './backup-view.js';

const main = document.querySelector('main');
const recipes = indexedRecipes();
const backup = backupService(recipes);
let unsubscribeBackup;
let writes = 0;
const resumeUpdate = watchUpdates(navigator.serviceWorker,
  () => writes > 0 || main.querySelector('form, .receipt'), () => location.reload(),
  document.getElementById('me').content.querySelector('#release')?.textContent);

function show(template, heading) {
  main.replaceChildren(document.getElementById(template).content.cloneNode(true));
  if (heading) main.querySelector('h1').textContent = heading;
}

let stopCarousel;

async function trackWrite(operation) {
  writes++;
  try {
    const saved = await operation();
    backup.changed();
    return saved;
  } finally {
    writes--;
    resumeUpdate();
  }
}

async function saveChange(button, operation, destination) {
  if (button.disabled) return;
  const alert = main.querySelector(':scope > [role="alert"], form [role="alert"]');
  const controls = button.form ? [...button.form.elements].filter(control => !control.disabled) : [button];
  for (const control of controls) control.disabled = true;
  try {
    await trackWrite(operation);
    if (button.isConnected) location.replace(destination);
    else if (!main.querySelector('form')) render();
  } catch (error) {
    alert.textContent = error instanceof PhotoConflict
      ? error.message : '操作失败，请检查本机存储空间，释放空间后重试。';
    for (const control of controls) control.disabled = false;
  }
}

function showEditor(title, row, available) {
  show('editor', title);
  const form = main.querySelector('form');
  const input = form.elements.namedItem('name');
  input.value = row?.name ?? '';
  const readFields = editFields(form, row, available);
  const readPhotos = editPhotos(form, row?.imageIds ?? [], recipes);
  const back = row ? recipePath(row.id) : '#/';
  form.querySelector('a').href = back;
  form.onsubmit = event => {
    event.preventDefault();
    let name;
    try {
      name = recipeName(input.value);
    } catch (error) {
      form.querySelector('[role="alert"]').textContent = error.message;
      input.focus();
      return;
    }
    const fields = readFields();
    const items = readPhotos();
    saveChange(form.querySelector('[type="submit"]'), async () => {
      if (row) return recipes.update(row.id, name, fields, { original: row.imageIds, items });
      await recipes.add(name, fields, items);
      resetFilters();
    }, back);
  };
}

function showDetail(row) {
  show('detail', row.name);
  showGallery(main.querySelector('.gallery'), row, recipes);
  main.querySelector('.recipe-actions a').href = `${recipePath(row.id)}/edit`;
  showFields(main.querySelector('.fields'), row);
  showNotes(main.querySelector('.notes'), row, recipes, trackWrite, resumeUpdate);
  const button = main.querySelector('.recipe-actions button');
  button.onclick = () => {
    if (confirm(`确定删除『${row.name}』吗？删除后无法恢复。`)) {
      saveChange(button, () => recipes.remove(row.id), '#/');
    }
  };
}

async function showUsage(output) {
  try {
    const { usage } = await navigator.storage.estimate();
    if (Number.isFinite(usage)) output.textContent = `本地存储占用约 ${(usage / 1024 ** 2).toFixed(1)} MiB`;
  } catch { /* 不支持估算时保留原说明 */ }
}

let revision = 0;
async function render() {
  const current = ++revision;
  const hash = location.hash;
  const { title, home, id, editing } = route(hash);
  stopCarousel?.();
  unsubscribeBackup?.();
  unsubscribeBackup = undefined;
  stopCarousel = undefined;
  main.replaceChildren();
  try {
    if (home || editing || hash === '#/new') {
      const rows = await recipes.list();
      if (current !== revision) return;
      if (home) {
        show(rows.length ? 'recipes' : 'home');
        if (rows.length) stopCarousel = browseHome(main, rows, recipes);
      } else {
        const row = editing ? rows.find(item => item.id === id) : undefined;
        if (editing && !row) show('message', '菜谱不存在');
        else showEditor(title, row, tags(rows.flatMap(item => item.tagList)));
      }
    } else if (id) {
      const row = await recipes.get(id);
      if (current !== revision) return;
      if (!row) show('message', '菜谱不存在');
      else showDetail(row);
    } else if (hash === '#/order') {
      const rows = await recipes.list();
      if (current !== revision) return;
      if (!rows.length) show('message', '还没有菜谱');
      else {
        show('order');
        chooseDishes(main.querySelector('form'), rows, recipes, trackWrite, order => {
          show('submitted');
          main.querySelector('.receipt').append(receipt(order));
          main.querySelector('.again').onclick = render;
          main.focus();
          window.scrollTo(0, 0);
          resumeUpdate();
        });
      }
    } else if (hash === '#/orders') {
      const orders = await recipes.orders();
      if (current !== revision) return;
      show('orders');
      showHistory(main, orders, recipes, trackWrite);
    } else if (hash === '#/me') show('me');
    else if (hash === '#/settings') {
      show('settings');
      showUsage(main.querySelector('.usage'));
      unsubscribeBackup = showBackup(main.querySelector('.backup'), backup);
    } else show('pending', title);
  } catch {
    if (current !== revision) return;
    show('message', '无法读取本机菜谱，请刷新重试。');
  }
  document.title = home ? '菜谱本' : `${title} · 菜谱本`;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === (home ? '#/' : hash)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  resumeUpdate();
}

window.addEventListener('hashchange', render);
render();
async function prepareOffline() {
  const service = navigator.serviceWorker;
  if (!service) return;
  const isUncontrolled = !service.controller;
  const status = document.getElementById('offline');
  const failed = '离线准备失败，请联网刷新重试';
  if (isUncontrolled) status.textContent = '正在准备离线使用…';
  try {
    const registration = await service.register('./sw.js', { updateViaCache: 'none' });
    const check = () => registration.update().catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    window.addEventListener('online', check);
    if (!isUncontrolled) return check();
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
    if (isUncontrolled) status.textContent = failed;
  }
}
prepareOffline();
