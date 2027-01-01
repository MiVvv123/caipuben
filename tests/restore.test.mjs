import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreSnapshot } from '../restore.js';
import { describeSnapshot, uploadSnapshot } from '../upload.js';
import { indexedRecipes, memoryRecipes } from '../recipes.js';
import { backupService } from '../backup.js';
import { github } from '../github.js';

const config = { owner: 'owner', repo: 'private', token: 'mock-only', enabled: false };
const jpeg = new Blob([new Uint8Array([255, 216, 255, 1])], { type: 'image/jpeg' });
const verify = async () => true;

async function fixture() {
  const source = memoryRecipes();
  const photos = ['b', 'a'].map(id => ({ id, blob: jpeg, width: 1, height: 1, createdAt: 1 }));
  const dish = await source.add('备份菜谱', { steps: ['蒸'] }, photos);
  await source.saveNote(dish.id, { date: '2025-03-02', text: '很好' });
  await source.submitOrder([dish]);
  const snapshot = await source.snapshot();
  const { data } = await describeSnapshot(snapshot);
  data.exportedAt = '2026-01-01T00:00:00.000Z';
  const local = memoryRecipes();
  const old = await local.add('本机菜谱', {}, [{ ...photos[0], id: 'old' }]);
  await local.submitOrder([old]);
  const calls = [];
  const files = ['manifest.json', 'images/a.jpg', 'images/b.jpg'];
  const fetch = async (url, options) => {
    const path = new URL(url).pathname.replace('/repos/owner/private', '');
    calls.push({ path, method: options.method, url, accept: options.headers.Accept });
    if (path === '/user') return Response.json({ login: 'owner' });
    if (path === '') return Response.json({ private: true, visibility: 'private', default_branch: 'main' });
    if (path === '/git/ref/heads/main') return Response.json({ object: { sha: 'pinned' } });
    if (path === '/git/commits/pinned') return Response.json({ tree: { sha: 'root' } });
    if (path === '/git/trees/root') return Response.json({ tree: files.map(path => ({ path, sha: `sha-${path}` })) });
    if (path === '/contents/manifest.json') return Response.json(data);
    if (path.startsWith('/contents/images/')) return new Response(jpeg);
    throw Error('unexpected');
  };
  return { snapshot, data, local, calls, files, fetch, api: github(config, { fetch }) };
}

test('固定同一提交下载全部内容后才确认，恢复照片顺序、心得、历史并跳过重复上传', async () => {
  const { snapshot, local, calls, api } = await fixture();
  const checkpoint = await restoreSnapshot(api, local, message => {
    assert.match(message, /备份时间：.+\n菜谱数：1\n本机现有数据将被替换/);
    const reads = calls.filter(call => call.path.startsWith('/contents/'));
    assert.equal(reads.length, 3);
    assert.ok(reads.every(call => call.url.endsWith('?ref=pinned') && call.accept === 'application/vnd.github.raw+json'));
    return true;
  }, verify);
  const restored = await local.snapshot();
  assert.deepEqual(restored, snapshot);
  await uploadSnapshot(api, restored, checkpoint);
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('取消恢复不改变任何本机记录', async () => {
  const { api, local } = await fixture();
  const before = await local.snapshot();
  assert.equal(await restoreSnapshot(api, local, () => false, verify), null);
  assert.deepEqual(await local.snapshot(), before);
});

for (const [label, change] of [
  ['版本不兼容', f => { f.data.schemaVersion = 2; }],
  ['缺图', f => f.files.pop()],
  ['摘要错误', f => { f.data.images[0].sha256 = '0'.repeat(64); }],
  ['重复 ID', f => f.data.recipes.push(f.data.recipes[0])],
  ['心得日期错误', f => { f.data.recipes[0].notes[0].date = '2025-02-29'; }],
  ['无效步骤', f => { f.data.recipes[0].steps = null; }],
  ['断网', f => { f.api.contents = async () => { throw Error('网络失败'); }; }],
]) {
  test(`${label}时不确认、不覆盖`, async t => {
    const f = await fixture();
    const before = await f.local.snapshot();
    change(f);
    const confirm = t.mock.fn(() => true);
    await assert.rejects(restoreSnapshot(f.api, f.local, confirm, verify));
    assert.equal(confirm.mock.callCount(), 0);
    assert.deepEqual(await f.local.snapshot(), before);
  });
}

test('原子写入报告空间不足，保留原数据', async () => {
  const { api, local } = await fixture();
  const before = await local.snapshot();
  local.replaceAll = async () => { throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(restoreSnapshot(api, local, () => true, verify), /空间不足/);
  assert.deepEqual(await local.snapshot(), before);
});

test('恢复下载中暂停手动和自动上传，取消后保留原配置', async t => {
  const { local, fetch, calls } = await fixture();
  const gate = Promise.withResolvers();
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => { delete globalThis.createImageBitmap; });
  const service = backupService(local, { fetch: async (...args) => { await gate.promise; return fetch(...args); } });
  const pending = service.restore(config, () => false);
  service.changed();
  await service.manual();
  gate.resolve();
  assert.equal(await pending, false);
  assert.equal(service.read().token, '');
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('自动已开启时下载期间有本地变更，取消覆盖并恢复待上传状态', async t => {
  const { local, fetch, calls } = await fixture();
  const gate = Promise.withResolvers();
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => { delete globalThis.createImageBitmap; });
  const localStorage = { getItem: () => JSON.stringify({ ...config, enabled: true, lastSuccess: Date.now() }), setItem() {} };
  const service = backupService(local, { localStorage, fetch: async (...args) => { await gate.promise; return fetch(...args); } });
  const pending = service.restore(config, () => true);
  await local.add('恢复期间新增');
  service.changed();
  gate.resolve();
  assert.equal(await pending, false);
  assert.equal(service.read().status, '待备份');
  assert.ok(service.read().dueAt > Date.now());
  assert.ok(calls.every(call => call.method === 'GET'));
  service.configure(config);
});

test('设置存储已满时，确认后仍不替换原菜谱', async () => {
  const f = await fixture();
  const before = await f.local.snapshot();
  f.data.recipes = f.data.images = f.data.orders = [];
  const localStorage = { getItem: () => null, setItem() { throw new DOMException('full', 'QuotaExceededError'); } };
  const service = backupService(f.local, { localStorage, fetch: f.fetch });
  await assert.rejects(service.restore(config, () => true), /空间/);
  assert.deepEqual(await f.local.snapshot(), before);
});

test('模拟三表写到图片时配额耗尽，必须中止整个事务并还原设置', async t => {
  const f = await fixture();
  const before = await f.local.snapshot();
  let committed = structuredClone(before);
  let aborted = false;
  const db = { close() {}, transaction(names, mode) {
    assert.deepEqual(names, ['recipes', 'images', 'orders']);
    assert.equal(mode, 'readwrite');
    const pending = structuredClone(committed);
    const tx = {
      abort() { aborted = true; tx.onabort(); },
      objectStore: name => ({ name, clear() { pending[name] = []; }, add(row) {
        if (name === 'images') {
          assert.equal(pending.recipes[0].name, '备份菜谱');
          throw new DOMException('full', 'QuotaExceededError');
        }
        pending[name].push(row);
      } }),
    };
    setImmediate(() => { if (!aborted) { committed = pending; tx.oncomplete(); } });
    return tx;
  } };
  globalThis.indexedDB = { open() { const req = { result: db }; queueMicrotask(() => req.onsuccess()); return req; } };
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => { delete globalThis.indexedDB; delete globalThis.createImageBitmap; });
  let stored;
  const localStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; } };
  const service = backupService(indexedRecipes(), { localStorage, fetch: f.fetch });
  await assert.rejects(service.restore(config, () => true), /空间不足/);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(aborted);
  assert.deepEqual(committed, before);
  assert.equal(JSON.parse(stored).token, '');
});
