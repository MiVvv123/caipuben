import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSource, suggestions, tags } from '../fields.js';
import { memoryRecipes } from '../recipes.js';
import { showFields } from '../recipe-view.js';

test('来源按真实主机及子域识别，保留路径、参数和锚点', () => {
  for (const [sourceUrl, sourcePlatform] of [
    ['https://www.xiaohongshu.com/explore/1?foo=a#top', '小红书'],
    ['http://xhslink.com/a', '小红书'], ['https://v.DOUYIN.com./a', '抖音'],
    ['https://iesdouyin.com/', '抖音'], ['https://douyin.com:8080/', '抖音'],
    ['https://例子.测试/菜谱', '其他'], ['http://localhost:8080', '其他'], ['https://[::1]', '其他'],
    ['https://douyin.com@example.org', '其他'], ['https://notdouyin.com', '其他'],
    ['https://douyin.com.example.org', '其他'], ['https://example.org/?q=xhslink.com', '其他'],
  ]) assert.deepEqual(parseSource(` ${sourceUrl} `), { sourceUrl, sourcePlatform });
});

test('空白主动清除，非网址、不完整网址和其他协议不可点击', () => {
  assert.deepEqual(parseSource('  '), { sourceUrl: '', sourcePlatform: '' });
  for (const raw of ['abc', '//example.org', 'https:abc', 'https://', 'https:///abc', 'https://.', 'https://v..douyin.com',
    'https://a b.com', 'https://a\n.b', 'https://a\\b', 'javascript:alert(1)', 'data:text/html,test', 'ftp://a']) {
    assert.equal(parseSource(raw), null, raw);
  }
});

test('标签去空和去重保序；联想忽略大小写、排除已选', () => {
  const available = tags([' 甜 ', '快手', '', 'Tea', '甜', '冰Tea']);
  assert.deepEqual(available, ['甜', '快手', 'Tea', '冰Tea']);
  assert.deepEqual(suggestions(available, ['Tea'], ' te '), ['冰Tea']);
});

test('可选字段按序保存，过滤全空行、保留单侧食材、隔离输入快照', async () => {
  const repo = memoryRecipes();
  const fields = {
    sourceUrl: 'https://xhslink.com/abc', tagList: ['家常', ' 家常 ', '快手'],
    ingredients: [{ name: ' 鸡蛋 ', amount: '' }, { name: ' ', amount: ' ' }, { name: '', amount: ' 少许 ' }],
    steps: [' 洗净 ', ' ', '切块\n备用'],
  };
  const row = await repo.add('甲', fields);
  fields.ingredients[0].name = '另一个';
  fields.steps.reverse();
  assert.deepEqual(row.ingredients, [{ name: '鸡蛋', amount: '' }, { name: '', amount: '少许' }]);
  assert.deepEqual(row.steps, ['洗净', '切块\n备用']);
  assert.deepEqual(row.tagList, ['家常', '快手']);
  const reopened = memoryRecipes(await repo.list());
  assert.deepEqual(await reopened.get(row.id), row);
  const edited = await reopened.update(row.id, '乙', { ...fields, sourceUrl: 'https://..' });
  assert.equal(edited.sourceUrl, row.sourceUrl);
  assert.equal(edited.sourcePlatform, '小红书');
  assert.deepEqual(edited.steps, ['切块\n备用', '洗净']);
  assert.equal(edited.name, '乙');
  const cleared = await reopened.update(row.id, '乙', { sourceUrl: '' });
  assert.equal(cleared.sourceUrl, '');
  assert.equal(cleared.sourcePlatform, '');
  assert.deepEqual(cleared.tagList, []);
  assert.deepEqual(cleared.steps, []);
  assert.deepEqual(cleared.ingredients, []);
});

test('错误来源不阻止新增；详情使用安全新窗口链接并忽略不合法的存量值', async t => {
  const row = await memoryRecipes().add('甲', { sourceUrl: '错误' });
  assert.equal(row.sourceUrl, '');
  globalThis.document = { createElement: type => ({ type }) };
  t.after(() => { delete globalThis.document; });
  const nodes = [];
  const container = { append: node => nodes.push(node) };
  showFields(container, { ...row, sourceUrl: 'javascript:alert(1)' });
  assert.equal(nodes.length, 0);
  showFields(container, { ...row, sourceUrl: 'https://v.douyin.com/abc' });
  assert.deepEqual(nodes[0], { type: 'a', textContent: '抖音 · 查看原帖', href: 'https://v.douyin.com/abc', target: '_blank', rel: 'noopener' });
});
