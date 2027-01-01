import test from 'node:test';
import assert from 'node:assert/strict';
import { github } from '../github.js';
import { uploadSnapshot } from '../upload.js';
import { memoryRecipes } from '../recipes.js';
import { backupService } from '../backup.js';

const config = { owner: 'test', repo: 'private', token: 'mock-only-value', enabled: false };
const empty = { recipes: [], orders: [], images: [] };
const image = (id, contents = id) => ({ id, width: 5, height: 4, createdAt: 10, blob: new Blob([contents], { type: 'image/jpeg' }) });

function server(visibility = 'private') {
  const calls = [], files = new Map();
  let head = 'start', tree;
  async function fetch(url, options) {
    const { method, body, headers } = options;
    assert.equal(headers.Authorization, `Bearer ${config.token}`);
    const path = new URL(url).pathname.replace('/repos/test/private', '');
    const data = body && JSON.parse(body);
    calls.push({ path, method, data });
    const json = Response.json;
    if (path === '/user') return json({ login: 'test' });
    if (path === '') return json({ private: visibility !== 'public', visibility, default_branch: 'main' });
    if (path === '/git/ref/heads/main') return json({ object: { sha: head } });
    if (path === `/git/commits/${head}`) return json({ tree: { sha: 'base' } });
    if (path === '/git/trees/base') return json({ tree: [...files].map(([path, sha]) => ({ path, sha })) });
    if (path === '/git/blobs') return json({ sha: `blob${calls.length}` });
    if (path === '/git/trees') { tree = data.tree; return json({ sha: 'next' }); }
    if (path === '/git/commits') return json({ sha: `commit${calls.length}` });
    if (path === '/git/refs/heads/main') {
      for (const item of tree) {
        if (item.sha === null) files.delete(item.path);
        else files.set(item.path, item.sha);
      }
      head = data.sha;
      return json({});
    }
    throw Error('unexpected');
  }
  return { calls, files, fetch, api: github(config, { fetch, baseUrl: 'https://example.test' }) };
}

test('首次全量、无变化跳过、仅改文字、同 ID 换图及删除均按单次提交更新', async () => {
  const { api, calls, files } = server();
  const repo = memoryRecipes();
  const row = await repo.add('菜谱🍜', {}, [image('a'), image('b')]);
  await repo.submitOrder([row]);
  const snapshot = await repo.snapshot();
  const uploads = () => calls.filter(call => call.data?.encoding === 'base64').length;
  let checkpoint = await uploadSnapshot(api, snapshot);
  assert.equal(uploads(), 2);
  assert.equal(calls.filter(call => call.path === '/git/commits').length, 1);
  assert.equal(calls.at(-1).method, 'PATCH');
  assert.equal(calls.at(-1).data.force, false);
  assert.ok(!JSON.stringify(calls).includes(config.token));
  const manifest = JSON.parse(calls.find(call => call.data?.encoding === 'utf-8').data.content);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.orders.length, 1);
  assert.equal(manifest.recipes[0].name, '菜谱🍜');
  assert.equal(manifest.images[0].blob, undefined);
  assert.ok(manifest.exportedAt);
  const writes = calls.filter(call => call.method !== 'GET').length;
  assert.deepEqual(await uploadSnapshot(api, snapshot, checkpoint), checkpoint);
  assert.equal(calls.filter(call => call.method !== 'GET').length, writes);
  snapshot.recipes[0].name = '新菜谱';
  checkpoint = await uploadSnapshot(api, snapshot, checkpoint);
  assert.equal(uploads(), 2);
  snapshot.images = [image('a', 'different'), image('c')];
  snapshot.recipes[0].imageIds = ['a', 'c'];
  await uploadSnapshot(api, snapshot, checkpoint);
  assert.equal(uploads(), 4);
  assert.deepEqual([...files.keys()].sort(), ['images/a.jpg', 'images/c.jpg', 'manifest.json']);
});

test('拒绝公开和内部仓库，空设备不可覆盖已有清单', async () => {
  for (const visibility of ['public', 'internal']) {
    const { api, calls } = server(visibility);
    await assert.rejects(uploadSnapshot(api, empty), /私有/);
    assert.deepEqual(calls.map(call => call.method), ['GET', 'GET']);
  }
  const { api, files, calls } = server();
  files.set('manifest.json', 'previous');
  await assert.rejects(uploadSnapshot(api, empty), /先从备份恢复/);
  assert.ok(calls.every(call => call.method === 'GET'));
});

test('更新分支已成功但响应丢失时，下一次按远端清单确认，不重复提交', async () => {
  const { api, calls } = server();
  let pending;
  const interrupted = { ...api, async advance(...args) { await api.advance(...args); throw Error('网络中断'); } };
  await assert.rejects(uploadSnapshot(interrupted, empty, {}, value => { pending = value; }));
  const saved = await uploadSnapshot(api, empty, {}, undefined, pending);
  assert.equal(saved.head, pending.head);
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 1);
  await uploadSnapshot(api, empty, { ...saved, head: 'earlier' });
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 1);
});

test('勾选自动备份时测试连接仍只读，轮换令牌不丢待备份截止时间', async () => {
  let stored;
  const localStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; }, removeItem: () => { stored = null; } };
  const { fetch, calls } = server();
  const service = backupService(memoryRecipes(), { fetch, localStorage });
  const target = { ...config, enabled: true };
  await service.test(target);
  assert.equal(stored, undefined);
  assert.ok(calls.every(call => call.method === 'GET'));
  service.configure(target);
  service.changed();
  const { dueAt } = service.read();
  service.configure({ ...target, token: 'second-mock' });
  assert.equal(service.read().dueAt, dueAt);
  service.clear();
});

test('错误映射不回显服务端内容或请求细节', async () => {
  for (const [status, pattern] of [[401, /令牌/], [403, /权限/], [404, /找不到/], [409, /冲突/], [0, /网络/]]) {
    const api = github(config, { fetch: async () => {
      if (!status) throw Error(config.token);
      return new Response(config.token, { status });
    } });
    await assert.rejects(api.connect(), error => pattern.test(error.message) && !error.message.includes(config.token));
  }
});

test('本机设置、连接测试、手动备份、清除令牌及目标隔离', async () => {
  let stored;
  const localStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; }, removeItem: () => { stored = null; } };
  const { fetch, calls } = server();
  const service = backupService(memoryRecipes(), { fetch, localStorage });
  service.configure(config);
  await service.test();
  assert.ok(calls.every(call => call.method === 'GET'));
  await service.manual();
  assert.equal(service.read().status, '已成功');
  assert.ok(service.read().checkpoint.head);
  service.clear();
  assert.ok(!stored.includes(config.token));
  assert.equal(service.read().enabled, false);
  service.configure({ ...config, repo: 'another' });
  assert.equal(service.read().checkpoint, undefined);
});

test('响应丢失后清除令牌再连接同一仓库，仍认领已成功的提交', async () => {
  let stored;
  const localStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; }, removeItem: () => { stored = null; } };
  const { fetch, calls } = server();
  const service = backupService(memoryRecipes(), { localStorage, fetch: async (...args) => {
    const response = await fetch(...args);
    if (args[1].method === 'PATCH') throw Error('断网');
    return response;
  } });
  service.configure(config);
  await service.manual();
  service.clear();
  assert.ok(!stored.includes(config.token));
  service.configure(config);
  await service.manual();
  assert.equal(service.read().status, '已成功');
  assert.equal(calls.filter(call => call.method === 'PATCH').length, 1);
});
