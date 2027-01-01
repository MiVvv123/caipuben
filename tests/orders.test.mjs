import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryRecipes } from '../recipes.js';
import { orderSummary } from '../orders.js';
import { chooseDishes, receipt } from '../order-view.js';

test('点菜只填充公开卡片，勾选计数、失败重试及重复提交保护', async t => {
  const cards = [];
  const root = { cloneNode() {
    const parts = { strong: {}, small: {}, input: {}, img: {} };
    return { parts, querySelector: key => parts[key] };
  } };
  globalThis.document = { getElementById: () => ({ content: { firstElementChild: root } }) };
  t.after(() => { delete globalThis.document; });
  const submit = { disabled: true };
  const elements = Object.assign([submit], { requester: { value: 'custom' }, custom: { value: '外婆', focus() {} }, note: { value: '清淡' } });
  const fields = { '.grid': { append: card => cards.push(card.parts) }, '.order-submit': submit, '[role="alert"]': {} };
  const form = { elements, isConnected: true, querySelector: key => fields[key] };
  const repo = memoryRecipes();
  const rows = [await repo.add('甲', { tagList: ['快手'], steps: ['不可见'] }), await repo.add('乙')];
  const submitted = t.mock.fn();
  let failed = true;
  chooseDishes(form, rows, repo, async operation => {
    if (failed) throw new Error('quota');
    return operation();
  }, submitted);
  assert.equal(cards[0].small.textContent, '#快手');
  assert.ok(!JSON.stringify(cards).includes('不可见'));
  const toggle = (i, checked) => {
    cards[i].input.checked = checked;
    cards[i].input.onchange();
  };
  toggle(0, true);
  toggle(0, false);
  assert.equal(submit.disabled, true);
  toggle(1, true);
  toggle(0, true);
  assert.equal(submit.textContent, '已选 2 道 · 提交点菜');
  const event = { preventDefault() {} };
  await form.onsubmit(event);
  assert.equal(submit.disabled, false);
  assert.equal(cards[1].input.checked, true);
  failed = false;
  await Promise.all([form.onsubmit(event), form.onsubmit(event)]);
  assert.equal(submitted.mock.callCount(), 1);
  const history = await repo.orders();
  assert.equal(history.length, 1);
  assert.equal(orderSummary(history[0]), '外婆点的菜\n1. 乙\n2. 甲\n备注：清淡');
});

test('快照只含 ID 和菜名，改名、删除、改返回对象均不影响历史', async () => {
  const repo = memoryRecipes();
  const a = await repo.add('白菜', { steps: ['私密步骤'] });
  const b = await repo.add('蛋汤');
  const saved = await repo.submitOrder([b, a], { requester: ' 妈妈 ', note: ' 少辣 ' });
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
  assert.equal(orderSummary(await repo.submitOrder([row], { requester: ' ', note: ' ' })), '点菜单\n1. 甲');
  assert.equal(orderSummary(await repo.submitOrder([row], { note: '少辣' })), '点菜单\n1. 甲\n备注：少辣');
});

test('同毫秒提交按最新在前，重建后仅删除指定点菜单', async t => {
  t.mock.method(Date, 'now', () => 100);
  const repo = memoryRecipes();
  const row = await repo.add('甲');
  const first = await repo.submitOrder([row], { requester: '爸爸' });
  const second = await repo.submitOrder([row], { requester: '外婆' });
  const reopened = memoryRecipes([row], [], await repo.orders());
  assert.deepEqual(await reopened.orders(), [second, first]);
  await reopened.removeOrder(first.id);
  assert.deepEqual(await reopened.orders(), [second]);
  assert.deepEqual(await reopened.get(row.id), row);
});

test('复制编号摘要，权限拒绝仍显示可手动复制的文本', async t => {
  const repo = memoryRecipes();
  const order = await repo.submitOrder([await repo.add('甲')], { requester: '我', note: '少盐' });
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
