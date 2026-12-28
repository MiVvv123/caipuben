import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryRecipes } from '../recipes.js';
import { route } from '../route.js';

test('只需菜名，忽略首尾空白；空名和纯空白不写入', async () => {
  const recipes = memoryRecipes();
  for (const name of ['', ' \t　']) await assert.rejects(recipes.add(name), /请输入菜名/);
  const row = await recipes.add('  汤  ');
  assert.equal(row.name, '汤');
  assert.equal(route(`#/recipe/${row.id}`).id, row.id);
  await assert.rejects(recipes.rename(row.id, ' '));
  assert.deepEqual(await recipes.list(), [row]);
});

test('同毫秒并发新增、重开后时钟回拨，最新仍在前；改名不改变顺序', async t => {
  const clock = t.mock.method(Date, 'now', () => 100);
  const recipes = memoryRecipes();
  const [a, b] = await Promise.all([recipes.add('甲'), recipes.add('乙')]);
  assert.ok(b.createdAt > a.createdAt);
  clock.mock.mockImplementation(() => 90);
  const reopened = memoryRecipes(await recipes.list());
  const c = await reopened.add('丙');
  assert.ok(c.createdAt > b.createdAt);
  const edited = await reopened.rename(a.id, '丁');
  assert.equal(edited.createdAt, a.createdAt);
  assert.equal((await reopened.get(a.id)).name, '丁');
  assert.deepEqual(await reopened.list(), [c, b, edited]);
});

test('删除后列表和详情不再可见，过期编辑不能复活记录', async () => {
  const recipes = memoryRecipes();
  const { id } = await recipes.add('甲');
  await recipes.remove(id);
  await assert.rejects(recipes.rename(id, '乙'));
  assert.equal(await recipes.get(id), undefined);
  assert.deepEqual(await recipes.list(), []);
});

test('导入、查询和写入返回的嵌套数据互相隔离', async () => {
  const row = await memoryRecipes().add('甲');
  row.ingredients.push({ name: '水', amount: '' });
  const recipes = memoryRecipes([row]);
  row.ingredients.length = 0;
  (await recipes.get(row.id)).ingredients[0].name = '盐';
  (await recipes.list())[0].ingredients.length = 0;
  (await recipes.rename(row.id, '乙')).ingredients.length = 0;
  assert.deepEqual((await recipes.get(row.id)).ingredients, [{ name: '水', amount: '' }]);
});
