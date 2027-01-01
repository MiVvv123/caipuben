import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryRecipes } from '../recipes.js';
import { orderSummary } from '../orders.js';
import { receipt } from '../order-view.js';

test('快照只含 ID 和菜名，改名、删除、改返回对象均不影响历史', async () => {
  const repo = memoryRecipes();
  const a = await repo.add('白菜', { steps: ['私密步骤'] });
  const b = await repo.add('蛋汤');
  const saved = await repo.submitOrder([b, a], ' 妈妈 ', ' 少辣 ');
  assert.equal(orderSummary(saved), '妈妈点的菜\n1. 蛋汤\n2. 白菜\n备注：少辣');
  saved.items.length = 0;
  await repo.update(a.id, '新菜名');
  await repo.remove(b.id);
  const [history] = await repo.orders();
  assert.deepEqual(history.items, [{ recipeId: b.id, name: '蛋汤' }, { recipeId: a.id, name: '白菜' }]);
  assert.equal(history.requester, '妈妈');
  assert.equal(history.note, '少辣');
});

test('未选菜拒绝提交；可选项留空不产生冗余文字', async () => {
  const repo = memoryRecipes();
  await assert.rejects(repo.submitOrder([]), /选择菜品/);
  assert.deepEqual(await repo.orders(), []);
  const row = await repo.add('甲');
  assert.equal(orderSummary(await repo.submitOrder([row], ' ', ' ')), '点菜单\n1. 甲');
});

test('同毫秒提交按最新在前，重建后仅删除指定点菜单', async t => {
  t.mock.method(Date, 'now', () => 100);
  const repo = memoryRecipes();
  const row = await repo.add('甲');
  const first = await repo.submitOrder([row], '爸爸');
  const second = await repo.submitOrder([row], '外婆');
  const reopened = memoryRecipes([row], [], await repo.orders());
  assert.deepEqual(await reopened.orders(), [second, first]);
  await reopened.removeOrder(first.id);
  assert.deepEqual(await reopened.orders(), [second]);
  assert.deepEqual(await reopened.get(row.id), row);
});

test('复制编号摘要，权限拒绝仍显示可手动复制的文本', async t => {
  const repo = memoryRecipes();
  const order = await repo.submitOrder([await repo.add('甲')], '我', '少盐');
  const fields = { time: {}, '.summary': {}, '.copy': {}, '[role="status"]': {} };
  const root = { cloneNode: () => ({ querySelector: key => fields[key] }) };
  globalThis.document = { getElementById: () => ({ content: { firstElementChild: root } }) };
  const writeText = t.mock.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  t.after(() => { delete globalThis.document; delete navigator.clipboard; });
  receipt(order);
  await fields['.copy'].onclick();
  assert.equal(writeText.mock.calls[0].arguments[0], '我点的菜\n1. 甲\n备注：少盐');
  assert.equal(fields['[role="status"]'].textContent, '已复制');
  writeText.mock.mockImplementation(async () => { throw new Error('denied'); });
  await fields['.copy'].onclick();
  assert.match(fields['[role="status"]'].textContent, /长按/);
  assert.equal(fields['.summary'].textContent, orderSummary(order));
});
