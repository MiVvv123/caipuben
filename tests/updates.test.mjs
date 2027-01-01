import test from 'node:test';
import assert from 'node:assert/strict';
import { watchUpdates } from '../updates.js';

test('首次接管不刷新；新版本接管时只刷新一次', () => {
  const service = new EventTarget();
  let count = 0;
  const resume = watchUpdates(service, () => false, () => count++);
  service.controller = {};
  service.dispatchEvent(new Event('controllerchange'));
  assert.equal(count, 0);
  service.controller = {};
  service.dispatchEvent(new Event('controllerchange'));
  resume();
  service.dispatchEvent(new Event('controllerchange'));
  assert.equal(count, 1);
});

test('浏览窗口立即刷新；编辑窗口等到表单离开且写入结束', () => {
  const service = Object.assign(new EventTarget(), { controller: { postMessage() {} } });
  const refreshed = [];
  let form = true;
  let writing = false;
  watchUpdates(service, () => false, () => refreshed.push('home'));
  const resume = watchUpdates(service, () => form || writing, () => refreshed.push('editor'));
  service.controller = {};
  service.dispatchEvent(new Event('controllerchange'));
  assert.deepEqual(refreshed, ['home']);
  writing = true;
  form = false;
  resume();
  assert.deepEqual(refreshed, ['home']);
  writing = false;
  resume();
  assert.deepEqual(refreshed, ['home', 'editor']);
});

test('脚本启动前已切换控制器，版本不同才刷新', () => {
  const service = new EventTarget();
  let count = 0;
  service.controller = { postMessage({ type }) {
    for (const release of ['v5', 'v6']) {
      service.dispatchEvent(Object.assign(new Event('message'), { source: this, data: { type, release } }));
      assert.equal(count, release === 'v5' ? 0 : 1);
    }
  } };
  watchUpdates(service, () => false, () => count++, 'v5');
  assert.equal(count, 1);
});

test('旧版 HTML 没有版本标记时，新脚本仍能显示页面并请求一次刷新', async t => {
  const service = Object.assign(new EventTarget(), { register: async () => ({ update: async () => {} }) });
  service.controller = { postMessage({ type }) {
    queueMicrotask(() => service.dispatchEvent(Object.assign(new Event('message'), {
      source: this, data: { type, release: 'v5' },
    })));
  } };
  const reload = t.mock.fn();
  const main = { querySelector: () => null, replaceChildren() {}, focus() {} };
  const page = Object.assign(new EventTarget(), {
    querySelector: () => main, querySelectorAll: () => [],
    getElementById: () => ({ content: { querySelector: () => null, cloneNode: () => ({}) } }),
  });
  Object.defineProperty(navigator, 'serviceWorker', { value: service, configurable: true });
  globalThis.window = Object.assign(new EventTarget(), { scrollTo() {} });
  globalThis.location = { hash: '#/me', reload };
  globalThis.document = page;
  t.after(() => {
    delete navigator.serviceWorker;
    delete globalThis.window;
    delete globalThis.location;
    delete globalThis.document;
  });
  await import('../app.js');
  assert.equal(page.title, '我 · 菜谱本');
  assert.equal(reload.mock.callCount(), 1);
});
