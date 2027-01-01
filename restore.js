import { parseSource } from './fields.js';
import { validDate } from './notes.js';
import { describeSnapshot, digest } from './upload.js';

const text = value => typeof value === 'string';
const filled = value => text(value) && value.trim().length > 0;
const time = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const identifier = value => text(value) && /^[a-z0-9_-]+$/i.test(value) && !Object.hasOwn(Object.prototype, value);
const list = (values, check) => Array.isArray(values) && values.every(check);

function unique(rows, check) {
  return list(rows, row => identifier(row?.id) && check(row)) && new Set(rows.map(row => row.id)).size === rows.length;
}

function validRecipe(row) {
  return filled(row.name) && time(row.createdAt) && time(row.updatedAt) &&
    text(row.sourceUrl) && parseSource(row.sourceUrl)?.sourcePlatform === row.sourcePlatform && text(row.sourcePlatform) &&
    list(row.tagList, text) && list(row.steps, text) && list(row.imageIds, identifier) &&
    new Set(row.imageIds).size === row.imageIds.length &&
    list(row.ingredients, item => text(item?.name) && text(item.amount)) &&
    unique(row.notes, note => text(note.date) && validDate(note.date) && filled(note.text));
}

function validate(data) {
  if (data?.schemaVersion !== 1) throw Error('备份版本不兼容');
  if (!text(data.exportedAt) || !Number.isFinite(Date.parse(data.exportedAt)) ||
      !unique(data.recipes, validRecipe) ||
      !unique(data.orders, order => time(order.createdAt) && text(order.requester) && text(order.note) &&
        list(order.items, item => identifier(item?.recipeId) && filled(item.name)) && order.items.length > 0) ||
      !unique(data.images, image => time(image.createdAt) && [image.width, image.height].every(n =>
        Number.isInteger(n) && n > 0 && n <= 1600) && /^[a-f0-9]{64}$/.test(image.sha256))) {
    throw Error('备份清单格式错误或内容不完整');
  }
  const ids = new Set(data.images.map(image => image.id));
  const used = new Set(data.recipes.flatMap(recipe => recipe.imageIds));
  if (ids.size !== used.size || [...used].some(id => !ids.has(id))) throw Error('备份图片清单与菜谱不一致');
}

async function verifyPhoto(blob, image) {
  const bitmap = await createImageBitmap(blob);
  try {
    return bitmap.width === image.width && bitmap.height === image.height;
  } finally {
    bitmap.close();
  }
}

export async function restoreSnapshot(client, recipes, confirm, verify = verifyPhoto, prepare = () => {}) {
  const { head } = await client.connect();
  const raw = await client.contents('manifest.json', head);
  let data;
  try {
    data = JSON.parse(await raw.text());
  } catch {
    throw Error('无法解析备份清单');
  }
  validate(data);
  const commit = await client.get(`/git/commits/${head}`);
  const tree = await client.get(`/git/trees/${commit.tree.sha}?recursive=1`);
  const files = new Map(tree.tree.map(file => [file.path, file.sha]));
  if (tree.truncated || !files.has('manifest.json')) throw Error('无法核对备份文件列表');
  const images = [];
  const uploaded = {};
  for (const image of data.images) {
    const { id, width, height, createdAt, sha256 } = image;
    const path = `images/${id}.jpg`;
    if (!files.has(path)) throw Error('备份缺少图片');
    const bytes = await client.contents(path, head);
    const blob = bytes.slice(0, bytes.size, 'image/jpeg');
    const header = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
    if (header[0] !== 255 || header[1] !== 216 || header[2] !== 255 || await digest(blob) !== sha256 ||
        !await verify(blob, image).catch(() => false)) throw Error('备份图片已损坏或尺寸不符');
    uploaded[id] = { sha: files.get(path), sha256 };
    images.push({ id, width, height, createdAt, blob });
  }
  const snapshot = { recipes: data.recipes, images, orders: data.orders };
  const { fingerprint } = await describeSnapshot(snapshot);
  const date = new Date(data.exportedAt).toLocaleString('zh-CN');
  if (!confirm(`备份时间：${date}\n菜谱数：${data.recipes.length}\n本机现有数据将被替换，确定恢复吗？`)) return null;
  const checkpoint = { head, uploaded, fingerprint, manifestSha: files.get('manifest.json') };
  const rollback = prepare(checkpoint);
  try {
    await recipes.replaceAll(snapshot);
  } catch (error) {
    rollback?.();
    throw Error(error?.name === 'QuotaExceededError' ? '存储空间不足，原数据已保留。' : '恢复写入失败，原数据已保留。');
  }
  return checkpoint;
}
