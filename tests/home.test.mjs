import test from 'node:test';
import assert from 'node:assert/strict';
import { findRecipes } from '../home.js';
import { startCarousel, wrap } from '../carousel.js';
import { showPhoto } from '../photo-view.js';

const rows = [
  { name: '鱼汤', createdAt: 1, tagList: ['快手', '清淡'], ingredients: [{ name: 'Tofu', amount: '半块' }] },
  { name: '白菜', createdAt: 3, tagList: ['清淡'], ingredients: [] },
  { name: 'Tea蛋', createdAt: 2, tagList: ['快手', 'LowCarb'], ingredients: [] },
];

test('搜索覆盖菜名、食材名、标签，不匹配用量；忽略大小写与首尾空白', () => {
  for (const [query, index] of [[' tea ', 2], ['OFU', 0], ['carB', 2], ['白', 1]]) {
    assert.deepEqual(findRecipes(rows, { query }), [rows[index]]);
  }
  assert.deepEqual(findRecipes(rows, { query: '半块' }), []);
});

test('多选取交集，同时应用搜索，空选择不过滤', () => {
  const selected = ['清淡', '快手'];
  assert.deepEqual(findRecipes(rows, { selected, query: '豆' }), []);
  assert.deepEqual(findRecipes(rows, { selected, query: 'To' }), [rows[0]]);
  assert.equal(findRecipes(rows, { selected: [] }).length, 3);
  assert.deepEqual(findRecipes([], {}), []);
});

test('默认最近添加，中文按拼音排序，均不改变输入顺序', () => {
  assert.deepEqual(findRecipes(rows), [rows[1], rows[2], rows[0]]);
  const chinese = [rows[0], rows[1], { ...rows[2], name: '蛋汤' }];
  assert.deepEqual(findRecipes(chinese, { sort: 'name' }).map(r => r.name), ['白菜', '蛋汤', '鱼汤']);
  assert.equal(chinese[0].name, '鱼汤');
});

test('循环索引跨左右边界，单菜不启动动画但防止拖动误点', t => {
  assert.deepEqual([-7, -1, 0, 3, 7].map(i => wrap(i, 3)), [2, 2, 0, 0, 1]);
  const shown = [];
  const view = { querySelector: () => ({ offsetWidth: 200 }), setPointerCapture() {}, hasPointerCapture: () => true };
  startCarousel(view, [rows[0]], (_, row) => shown.push(row));
  view.onpointerdown({ isPrimary: true, button: 0, pointerId: 1, clientX: 10, target: { closest: () => view } });
  view.onpointermove({ pointerId: 1, clientX: 35 });
  view.onpointerup({ pointerId: 1 });
  const preventDefault = t.mock.fn();
  view.onclick({ detail: 1, preventDefault });
  assert.equal(preventDefault.mock.callCount(), 1);
  assert.deepEqual(shown, [rows[0]]);
});

test('轮播按时间推进，暂停、回拖防误点、减少动态效果和离开清理', t => {
  const frames = new Map();
  let serial = 0;
  const media = Object.assign(new EventTarget(), { matches: false });
  globalThis.matchMedia = () => media;
  globalThis.requestAnimationFrame = callback => { frames.set(++serial, callback); return serial; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => { delete globalThis.matchMedia; delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
  const cards = new Set();
  const view = Object.assign(new EventTarget(), {
    querySelector: selector => selector === '.card' ? { offsetWidth: 200 } : null,
    setPointerCapture: t.mock.fn(), hasPointerCapture: () => false,
  });
  const stop = startCarousel(view, rows, (_, row) => {
    const card = { row, style: {}, remove: () => cards.delete(card) };
    cards.add(card);
    return card;
  });
  const center = () => [...cards].find(card => card.tabIndex === 0).row;
  assert.equal(center(), rows[0]);
  for (let time = 0; time <= 15000; time += 50) {
    const callback = frames.get(serial);
    frames.delete(serial);
    callback(time);
  }
  assert.equal(center(), rows[1]);
  assert.equal(cards.size, 3);
  view.onpointerenter({ pointerType: 'mouse' });
  assert.equal(frames.size, 0);
  view.onpointerleave();
  assert.equal(frames.size, 1);
  view.onpointerdown({ isPrimary: true, button: 0, pointerId: 3, clientX: 10, target: { closest: () => null } });
  assert.equal(view.setPointerCapture.mock.callCount(), 1);
  view.onpointerleave();
  assert.equal(frames.size, 0);
  view.onpointerup({ pointerId: 3 });
  assert.equal(frames.size, 1);
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  assert.equal(frames.size, 0);
  const down = () => view.onpointerdown({ isPrimary: true, button: 0, pointerId: 1, clientX: 0, target: { closest: () => null } });
  const click = { detail: 1, preventDefault: t.mock.fn() };
  down();
  view.onpointermove({ pointerId: 1, clientX: -210 });
  assert.equal(center(), rows[2]);
  view.onpointermove({ pointerId: 1, clientX: 0 });
  view.onpointerup({ pointerId: 1 });
  view.onclick(click);
  assert.equal(click.preventDefault.mock.callCount(), 1);
  down();
  view.onpointerup({ pointerId: 1 });
  view.onclick(click);
  assert.equal(click.preventDefault.mock.callCount(), 1);
  stop();
  media.matches = false;
  media.dispatchEvent(new Event('change'));
  assert.equal(frames.size, 0);
});

test('快速筛选不重复读取正在加载的封面，离开后可重试', async t => {
  const img = { isConnected: false };
  const recipes = { image: t.mock.fn(async () => ({})) };
  await Promise.all([showPhoto(img, 'a', recipes), showPhoto(img, 'a', recipes)]);
  assert.equal(recipes.image.mock.callCount(), 1);
  await showPhoto(img, 'a', recipes);
  assert.equal(recipes.image.mock.callCount(), 2);
});
