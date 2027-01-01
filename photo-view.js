import { compressPhoto } from './photos.js';

function preview(img, blob) {
  const url = URL.createObjectURL(blob);
  img.onload = img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

export async function showPhoto(img, id, recipes) {
  if (!id) return;
  try {
    const photo = await recipes.image(id);
    if (img.isConnected && photo) preview(img, photo.blob);
  } catch {
    img.alt = '图片读取失败';
  }
}

export function showGallery(container, row, recipes) {
  row.imageIds.forEach((id, index) => {
    const img = document.createElement('img');
    img.alt = `${row.name} ${index + 1}/${row.imageIds.length}`;
    container.append(img);
    showPhoto(img, id, recipes);
  });
}

export function editPhotos(form, imageIds, recipes) {
  const list = form.querySelector('.photos');
  const status = form.querySelector('.photo-status');
  const submit = form.querySelector('[type="submit"]');
  const pickers = form.querySelectorAll('[type="file"]');
  const entries = new Map();

  function append(photo) {
    const item = document.getElementById('photo').content.firstElementChild.cloneNode(true);
    entries.set(item, photo);
    list.append(item);
    const img = item.querySelector('img');
    if (photo.blob) preview(img, photo.blob);
    else showPhoto(img, photo.id, recipes);
    item.querySelector('.cover').onclick = () => list.prepend(item);
    item.querySelector('.previous').onclick = () => item.previousElementSibling?.before(item);
    item.querySelector('.next').onclick = () => item.nextElementSibling?.after(item);
    item.querySelector('.remove').onclick = () => {
      entries.delete(item);
      item.remove();
    };
  }

  for (const id of imageIds) append({ id });
  for (const picker of pickers) {
    picker.onchange = async () => {
      const files = [...picker.files];
      picker.value = '';
      if (!files.length || submit.disabled) return;
      submit.disabled = true;
      for (const input of pickers) input.disabled = true;
      let failed = 0;
      for (const [i, file] of files.entries()) {
        status.textContent = `正在处理图片 ${i + 1}/${files.length}`;
        try {
          const photo = await compressPhoto(file);
          if (!form.isConnected) return;
          append(photo);
        } catch {
          failed++;
        }
        if (!form.isConnected) return;
      }
      status.textContent = failed ? `有 ${failed} 张图片无法处理，请重新选择` : '';
      for (const input of pickers) input.disabled = false;
      submit.disabled = false;
    };
  }
  return () => [...list.children].map(item => entries.get(item));
}

export async function showUsage(output) {
  try {
    const { usage } = await navigator.storage.estimate();
    if (Number.isFinite(usage)) output.textContent = `本地存储占用约 ${(usage / 1024 ** 2).toFixed(1)} MiB`;
  } catch { /* 不支持估算时保留原说明 */ }
}
