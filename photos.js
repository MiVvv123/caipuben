export class PhotoConflict extends Error {
  constructor() {
    super('图片已在其他窗口修改，请重新打开菜谱后再编辑。');
  }
}

export function imageSize(width, height) {
  if (!(width > 0 && height > 0)) throw new Error('图片尺寸无效');
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export async function compressPhoto(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const { width, height } = imageSize(bitmap.width, bitmap.height);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob?.size || blob.type !== 'image/jpeg') throw new Error('图片压缩失败');
    return { id: crypto.randomUUID(), blob, width, height, createdAt: Date.now() };
  } finally {
    bitmap.close();
  }
}

// 已保存的图片只传 id；新图在表单提交前仅存在于内存。
export function imageChanges(previous, draft) {
  const existing = new Set(previous);
  const ids = new Set();
  const added = [];
  for (const photo of draft) {
    if (!photo.id || ids.has(photo.id)) throw new Error('图片编号无效');
    if (photo.blob) {
      if (existing.has(photo.id) || photo.blob.type !== 'image/jpeg' || !photo.blob.size) throw new Error('图片无效');
      added.push(photo);
    } else if (!existing.has(photo.id)) throw new Error('图片已移除');
    ids.add(photo.id);
  }
  return { imageIds: [...ids], added, removed: previous.filter(id => !ids.has(id)) };
}

export function orphanIds(rows, keys) {
  const used = new Set(rows.flatMap(row => row.imageIds));
  return keys.filter(id => !used.has(id));
}
