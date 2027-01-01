import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { route } from '../route.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url));
const scope = 'https://example.org/caipuben/';

test('哈希路由覆盖各页，未知地址回到首页', () => {
  for (const [path, title] of Object.entries({
    '': '首页', '#/': '首页', '#/new': '新增菜谱', '#/order': '点菜模式',
    '#/orders': '点菜单', '#/me': '我', '#/settings': '设置', '#/recipe/': '首页',
  })) assert.equal(route(path).title, title);
  assert.deepEqual(route('#/recipe/42'), { title: '菜谱详情', id: '42', editing: false });
  assert.deepEqual(route('#/recipe/42/edit'), { title: '编辑菜谱', id: '42', editing: true });
});

test('独立窗口从项目目录启动，图标尺寸与声明一致', () => {
  const manifest = JSON.parse(read('app.webmanifest'));
  assert.equal(manifest.name, '菜谱本');
  assert.equal(manifest.display, 'standalone');
  for (const path of [manifest.start_url, manifest.scope]) assert.equal(new URL(path, scope).href, scope);
  assert.deepEqual(manifest.icons.map(icon => icon.sizes), ['192x192', '512x512']);
  for (const icon of manifest.icons) {
    const png = read(icon.src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
});

function worker(cacheStorage, base = scope, skipWaiting = () => {}) {
  const handlers = {};
  runInNewContext(read('sw.js').toString(), {
    URL, Request, caches: cacheStorage,
    self: {
      registration: { scope: base }, clients: { claim() {} }, skipWaiting,
      addEventListener(name, handler) { handlers[name] = handler; },
    },
    fetch() { throw Error('offline'); },
  });
  return (name, path, extra = {}) => {
    let result;
    const capture = promise => { result = promise; };
    handlers[name]({ waitUntil: capture, respondWith: capture, request: new Request(new URL(path, base)), ...extra });
    return result;
  };
}

test('离线可读完整外壳，不拦截备份请求，升级只删除本项目旧缓存', async () => {
  const stores = new Map();
  const storage = {
    keys: () => [...stores.keys()], delete: key => stores.delete(key),
    open: async key => {
      if (!stores.has(key)) stores.set(key, new Map());
      const store = stores.get(key);
      return {
        addAll(requests) {
          for (const { url } of requests) {
            const base = url.startsWith(scope) ? scope : 'https://example.org/other/';
            assert.ok(url.startsWith(base));
            store.set(url, read(url.slice(base.length) || 'index.html'));
          }
        },
        match: url => store.get(url),
      };
    },
  };
  const dispatch = worker(storage);
  await dispatch('install');
  const [current] = stores.keys();
  const old = current + '-old';
  stores.set(old, new Map());
  await worker(storage, 'https://example.org/other/')('install');
  await dispatch('activate');
  assert.equal(stores.size, 2);
  assert.ok(!stores.has(old));
  const html = read('index.html');
  assert.deepEqual(await dispatch('fetch', './?from=home'), html);
  assert.deepEqual(await dispatch('fetch', './index.html'), html);
  for (const [, path] of html.toString().matchAll(/(?:src|href)="(\.\/[^"]+)"/g)) {
    if (path === './update.html') continue; // 联网修复入口不能由旧缓存提供。
    assert.deepEqual(await dispatch('fetch', path), read(path));
  }
  assert.deepEqual(await dispatch('fetch', './route.js'), read('route.js'));
  assert.deepEqual(await dispatch('fetch', './recipes.js'), read('recipes.js'));
  assert.deepEqual(await dispatch('fetch', './updates.js'), read('updates.js'));
  for (const path of ['./fields.js', './recipe-view.js', './notes.js', './note-view.js', './photos.js', './photo-view.js', './home.js', './carousel.js', './orders.js', './order-view.js']) {
    assert.deepEqual(await dispatch('fetch', path), read(path));
  }
  assert.equal(dispatch('fetch', './update.html'), undefined);
  for (const path of ['./backup.js', './backup-view.js', './backup-schedule.js', './github.js', './upload.js', './restore.js']) {
    assert.deepEqual(await dispatch('fetch', path), read(path));
  }
  let release;
  dispatch('message', './', { data: { type: 'shell-version' }, source: { postMessage: data => { release = data.release; } } });
  assert.ok(current.endsWith(`:${release}`));
  assert.ok(html.toString().includes(`当前版本 <span id="release">${release}</span> ·`));
  stores.get(current).delete(scope + 'recipes.js');
  let repaired;
  await dispatch('message', './', { data: { type: 'repair-shell' }, ports: [{ postMessage: ok => { repaired = ok; } }] });
  assert.equal(repaired, true);
  assert.deepEqual(await dispatch('fetch', './recipes.js'), read('recipes.js'));
  assert.equal(dispatch('fetch', 'https://api.github.com/user'), undefined);
});

test('所有资源缓存成功后才跳过等待；断网安装失败时旧版本继续工作', async () => {
  const events = [];
  const storage = { open: async () => ({ addAll: async () => { throw Error('offline'); } }) };
  const dispatch = worker(storage, scope, () => events.push('switch'));
  await assert.rejects(dispatch('install'), /offline/);
  assert.deepEqual(events, []);
  storage.open = async () => ({ addAll: async () => events.push('cached') });
  await dispatch('install');
  assert.deepEqual(events, ['cached', 'switch']);
});
