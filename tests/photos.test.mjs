import test from 'node:test';
import assert from 'node:assert/strict';
import { compressPhoto, imageSize, PhotoConflict } from '../photos.js';
import { memoryRecipes } from '../recipes.js';

const photo = id => ({ id, blob: new Blob([id], { type: 'image/jpeg' }), width: 10, height: 8, createdAt: 1 });

test('等比限制长边，保留小图尺寸，窄边最少一个像素', () => {
  assert.deepEqual(imageSize(4032, 3024), { width: 1600, height: 1200 });
  assert.deepEqual(imageSize(1080, 1920), { width: 900, height: 1600 });
  assert.deepEqual(imageSize(640, 480), { width: 640, height: 480 });
  assert.deepEqual(imageSize(1, 4000), { width: 1, height: 1600 });
  assert.throws(() => imageSize(0, 100));
});

test('JPEG 编码质量 0.82，成功和失败都释放解码位图', async t => {
  const close = t.mock.fn();
  const drawImage = t.mock.fn();
  let output = photo('jpeg').blob;
  globalThis.createImageBitmap = async () => ({ width: 3200, height: 1800, close });
  globalThis.document = { createElement: () => ({
    getContext: () => ({ fillRect() {}, drawImage }),
    toBlob(done, mime, quality) {
      assert.equal(mime, 'image/jpeg');
      assert.equal(quality, 0.82);
      done(output);
    },
  }) };
  t.after(() => { delete globalThis.createImageBitmap; delete globalThis.document; });
  const result = await compressPhoto({});
  assert.equal(result.blob, output);
  assert.deepEqual(drawImage.mock.calls[0].arguments.slice(1), [0, 0, 1600, 900]);
  output = null;
  await assert.rejects(compressPhoto({}), /压缩失败/);
  assert.equal(close.mock.callCount(), 2);
});

test('批量图片顺序、换封面、移除、心得写入和删除清理', async () => {
  const repo = memoryRecipes();
  const row = await repo.add('甲', {}, [photo('a'), photo('b')]);
  assert.deepEqual(row.imageIds, ['a', 'b']);
  const saved = await repo.update(row.id, '甲', {}, { original: row.imageIds, items: [{ id: 'b' }, photo('c')] });
  assert.deepEqual(saved.imageIds, ['b', 'c']);
  assert.equal(await repo.image('a'), undefined);
  await repo.saveNote(row.id, { date: '2025-01-01', text: '心得' });
  assert.deepEqual((await repo.get(row.id)).imageIds, ['b', 'c']);
  assert.equal(await (await repo.image('c')).blob.text(), 'c');
  await repo.remove(row.id);
  assert.equal(await repo.image('b'), undefined);
  assert.equal(await repo.image('c'), undefined);
});

test('旧窗口、无效登记与编号冲突都不覆盖原菜谱或残留新图', async () => {
  const repo = memoryRecipes();
  const row = await repo.add('甲', {}, [photo('a')]);
  await repo.add('乙', {}, [photo('b')]);
  const current = await repo.update(row.id, '甲', {}, { original: ['a'], items: [{ id: 'a' }, photo('c')] });
  await assert.rejects(repo.update(row.id, '误改', {}, { original: ['a'], items: [] }), PhotoConflict);
  for (const items of [[photo('d'), photo('b')], [{ id: 'missing' }], [photo('d'), photo('d')]]) {
    await assert.rejects(repo.update(row.id, '误改', {}, { original: current.imageIds, items }));
  }
  assert.deepEqual(await repo.get(row.id), current);
  assert.equal(await repo.image('d'), undefined);
  assert.ok(await repo.image('c'));
});

test('清理历史孤儿时保留其他菜谱引用的图片', async () => {
  const rows = ['甲', '乙'].map(id => ({ id, imageIds: ['shared'] }));
  const repo = memoryRecipes(rows, [photo('shared'), photo('unused')]);
  await repo.remove('甲');
  assert.ok(await repo.image('shared'));
  assert.equal(await repo.image('unused'), undefined);
});
