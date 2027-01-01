import test from 'node:test';
import assert from 'node:assert/strict';
import { localDate, validDate, newestFirst } from '../notes.js';
import { memoryRecipes } from '../recipes.js';

test('默认日期取本地年月日，月日补零；按实际日历验证闰日、月末和格式', () => {
  assert.equal(localDate(new Date(2027, 0, 1, 0, 10)), '2027-01-01');
  for (const date of ['2000-02-29', '2024-02-29', '2026-12-31']) assert.equal(validDate(date), true);
  for (const date of ['', '0000-01-01', '1900-02-29', '2025-02-29', '2025-04-31', '2025-13-01', '2025-2-3']) {
    assert.equal(validDate(date), false, date);
  }
});

test('日期降序不修改原数组，同日保留新写在前', () => {
  const dates = ['2026-01-01', '2026-12-03', '2026-12-03', '2025-12-31'];
  const rows = dates.map((date, id) => ({ id, date }));
  assert.deepEqual(newestFirst(rows).map(row => row.id), [1, 2, 0, 3]);
  assert.deepEqual(rows.map(row => row.date), dates);
});

test('新增、编辑、改日期、重开及删除均只更新对应心得', async () => {
  const repo = memoryRecipes();
  const { id } = await repo.add('甲', { steps: ['煮'] });
  const date = '2026-12-01';
  const first = (await repo.saveNote(id, { date, text: '  一  ' })).notes[0];
  assert.equal(first.text, '一');
  const second = (await repo.saveNote(id, { date, text: '二' })).notes[0];
  const edited = await repo.saveNote(id, { ...first, text: '改\n一' });
  assert.deepEqual(newestFirst(edited.notes).map(n => n.text), ['二', '改\n一']);
  const moved = await repo.saveNote(id, { ...first, date: '2026-12-02' });
  assert.deepEqual(newestFirst(moved.notes).map(n => n.id), [first.id, second.id]);
  await repo.update(id, '乙');
  const reopened = memoryRecipes(await repo.list());
  assert.deepEqual((await reopened.get(id)).notes, moved.notes);
  const result = await reopened.removeNote(id, first.id);
  assert.deepEqual(result.notes, [second]);
  assert.deepEqual(result.steps, ['煮']);
  assert.equal(result.name, '乙');
  await assert.rejects(reopened.saveNote(id, first), /不存在/);
});

test('日期无效、空白心得或已删除的菜谱均不产生写入', async () => {
  const repo = memoryRecipes();
  const row = await repo.add('甲');
  await assert.rejects(repo.saveNote(row.id, { date: '2025-02-29', text: '一' }), /日期/);
  await assert.rejects(repo.saveNote(row.id, { date: '2025-01-01', text: ' \n　' }), /请输入心得/);
  assert.deepEqual(await repo.get(row.id), row);
  await repo.remove(row.id);
  await assert.rejects(repo.saveNote(row.id, { date: '2025-01-01', text: '一' }), /不存在/);
  assert.deepEqual(await repo.list(), []);
});
