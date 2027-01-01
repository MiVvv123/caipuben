import test from 'node:test';
import assert from 'node:assert/strict';
import { backupSchedule } from '../backup-schedule.js';

const day = 86_400_000;
function setup(t, initial = {}, upload = async () => {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 2 * day });
  const state = { enabled: true, status: '未备份', lastSuccess: 0, dueAt: 0, retries: 0, reason: '', ...initial };
  const calls = [];
  const create = () => backupSchedule({
    read: () => state, patch: data => Object.assign(state, data),
    upload() { calls.push(Date.now()); return upload(); },
  });
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  }
  return { ...create(), create, state, calls, tick };
}

test('首次启动异步上传，重复启动及 24 小时边界不重复上传', async t => {
  const s = setup(t);
  s.start(); s.start();
  assert.equal(s.calls.length, 0);
  await s.tick(0);
  assert.equal(s.state.status, '已成功');
  assert.equal(s.state.lastSuccess, 2 * day);
  await s.tick(day - 1);
  assert.equal(s.calls.length, 1);
  await s.tick(1);
  assert.deepEqual(s.calls, [2 * day, 3 * day]);
});

test('最后一次修改后 60 秒合并上传，重开保留剩余时间', async t => {
  const s = setup(t);
  s.changed();
  await s.tick(50_000);
  s.changed();
  await s.tick(20_000);
  s.cancel(); s.create().start();
  await s.tick(39_999);
  assert.equal(s.calls.length, 0);
  assert.equal(s.state.status, '待备份');
  await s.tick(1);
  assert.equal(s.calls.length, 1);
});

test('重开恢复中断的上传，即使最近已成功过', async t => {
  const s = setup(t, { status: '备份中', lastSuccess: 2 * day - 1 });
  s.start(); await s.tick(0);
  assert.equal(s.calls.length, 1);
});

test('重试耗尽后若上次成功已超过一天，新启动仍会补传', async t => {
  const s = setup(t, { status: '失败', retries: 3, lastSuccess: day - 1 });
  s.start(true); await s.tick(0);
  assert.equal(s.calls.length, 1);
  assert.equal(s.state.status, '已成功');
});

test('关闭自动备份仍可手动上传，之后不自动调度', async t => {
  const s = setup(t, { enabled: false });
  s.start(); s.changed(); await s.tick(day);
  assert.equal(s.calls.length, 0);
  await s.manual();
  assert.equal(s.state.status, '已成功');
  await s.tick(day);
  assert.equal(s.calls.length, 1);
});

test('失败按 30、120、600 秒重试，重开不重置次数，耗尽后停止', async t => {
  const s = setup(t, {}, async () => { throw Error('网络不可用'); });
  await s.manual();
  assert.equal(s.state.reason, '网络不可用');
  s.cancel();
  const next = s.create(); next.start();
  for (const [i, delay] of [30_000, 120_000, 600_000].entries()) {
    assert.equal(s.state.retries, i + 1);
    await s.tick(delay - 1);
    assert.equal(s.calls.length, i + 1);
    await s.tick(1);
  }
  assert.equal(s.state.status, '失败');
  assert.equal(s.state.dueAt, 0);
  next.start(); await s.tick(day);
  assert.equal(s.calls.length, 4);
});

test('不可重试错误保留原因，手动再次成功清理错误', async t => {
  let fail = true;
  const s = setup(t, {}, async () => {
    if (fail) throw Object.assign(Error('请检查权限'), { noRetry: true });
  });
  await s.manual(); await s.tick(day);
  assert.equal(s.calls.length, 1);
  assert.equal(s.state.reason, '请检查权限');
  fail = false; await s.manual();
  assert.equal(s.state.reason, '');
  assert.equal(s.state.retries, 0);
});

for (const fail of [false, true]) {
  test(`上传中修改不丢失，前次${fail ? '失败' : '成功'}后串行补传`, async t => {
    const gate = Promise.withResolvers();
    const s = setup(t, {}, () => gate.promise);
    const first = s.manual();
    assert.equal(s.state.status, '备份中');
    s.changed(); await s.tick(65_000);
    assert.equal(s.calls.length, 1);
    if (fail) gate.reject(Error('超时')); else gate.resolve();
    await first;
    assert.equal(s.state.status, '待备份');
    await s.tick(0);
    assert.equal(s.calls.length, 2);
  });
}

test('取消清除定时，切换配置后忽略旧结果且不并发', async t => {
  const gate = Promise.withResolvers();
  const s = setup(t, {}, () => gate.promise);
  s.changed(); s.cancel(); await s.tick(day);
  assert.equal(s.calls.length, 0);
  const first = s.manual(); s.cancel();
  Object.assign(s.state, { status: '未备份', lastSuccess: 0 });
  s.start(); await s.tick(0);
  assert.equal(s.calls.length, 1);
  gate.resolve(); await first;
  assert.equal(s.state.lastSuccess, 0);
  await s.tick(0);
  assert.equal(s.calls.length, 2);
  assert.equal(s.state.status, '已成功');
});

test('等待旧配置上传结束期间的新修改仍享有完整合并窗口', async t => {
  const gate = Promise.withResolvers();
  const s = setup(t, {}, () => gate.promise);
  const first = s.manual(); s.cancel();
  s.state.status = '未备份';
  s.start(); await s.tick(0);
  s.changed(); gate.resolve(); await first;
  await s.tick(59_999);
  assert.equal(s.calls.length, 1);
  await s.tick(1);
  assert.equal(s.calls.length, 2);
});
