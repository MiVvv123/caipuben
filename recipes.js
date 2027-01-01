import { recipeFields } from './fields.js';
import { saveNote } from './notes.js';
import { makeOrder, timestampOrder } from './orders.js';
import { imageChanges, orphanIds, PhotoConflict } from './photos.js';

export function recipeName(value) {
  const name = value.trim();
  if (!name) throw new Error('请输入菜名');
  return name;
}

function create(name, latest, fields) {
  const createdAt = Math.max(Date.now(), latest + 1);
  return {
    id: crypto.randomUUID(), name: recipeName(name), createdAt, updatedAt: createdAt,
    sourceUrl: '', sourcePlatform: '', imageIds: [], notes: [], ...fields,
  };
}

function edits(modify) {
  return {
    update(id, name, fields, photos) {
      const values = recipeFields(fields);
      const draft = structuredClone(photos);
      return modify(id, row => {
        if (draft && (draft.original.length !== row.imageIds.length ||
            draft.original.some((key, index) => key !== row.imageIds[index]))) {
          throw new PhotoConflict();
        }
        return { ...values, name: recipeName(name) };
      }, draft?.items);
    },
    saveNote(id, { id: noteId, date, text }) {
      return modify(id, row => ({ notes: saveNote(row.notes, { id: noteId, date, text }) }));
    },
    removeNote(id, noteId) {
      return modify(id, row => ({ notes: row.notes.filter(note => note.id !== noteId) }));
    },
  };
}

function changed(recipe, patch) {
  if (!recipe) throw new Error('菜谱不存在');
  return { ...recipe, ...patch(recipe), updatedAt: Math.max(Date.now(), recipe.updatedAt + 1) };
}

const newestFirst = (a, b) => b.createdAt - a.createdAt;

export function memoryRecipes(initial = [], initialImages = [], initialOrders = []) {
  const orders = new Map(structuredClone(initialOrders).map(order => [order.id, order]));
  const rows = new Map(structuredClone(initial).map(row => [row.id, row]));
  const images = new Map(structuredClone(initialImages).map(image => [image.id, image]));
  function save(row, photos) {
    const removed = photos && registerImages(row, photos, added => {
      if (added.some(photo => images.has(photo.id))) throw new Error('图片编号重复');
      for (const photo of added) images.set(photo.id, photo);
    });
    rows.set(row.id, row);
    if (removed) cleanImages();
    return structuredClone(row);
  }
  function cleanImages() {
    for (const id of orphanIds([...rows.values()], [...images.keys()])) images.delete(id);
  }
  return {
    async snapshot() {
      return structuredClone({ recipes: [...rows.values()], images: [...images.values()], orders: [...orders.values()] });
    },
    async replaceAll(snapshot) {
      const data = structuredClone(snapshot);
      for (const [store, records] of [[rows, data.recipes], [images, data.images], [orders, data.orders]]) {
        store.clear();
        for (const record of records) store.set(record.id, record);
      }
    },
    async orders() { return structuredClone([...orders.values()]).sort(newestFirst); },
    async submitOrder(selection, details) {
      const order = timestampOrder(makeOrder(selection, details), orders.values());
      orders.set(order.id, order);
      return structuredClone(order);
    },
    async removeOrder(id) { orders.delete(id); },
    async list() { return structuredClone([...rows.values()]).sort(newestFirst); },
    async get(id) { return structuredClone(rows.get(id)); },
    async image(id) { return structuredClone(images.get(id)); },
    async add(name, fields = {}, photos = []) {
      let latest = 0;
      for (const row of rows.values()) latest = Math.max(latest, row.createdAt);
      return save(create(name, latest, recipeFields(fields)), structuredClone(photos));
    },
    ...edits(async (id, patch, photos) => save(changed(rows.get(id), patch), photos)),
    async remove(id) { rows.delete(id); cleanImages(); },
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('caipuben', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const recipes = db.createObjectStore('recipes', { keyPath: 'id' });
      recipes.createIndex('createdAt', 'createdAt');
      db.createObjectStore('images', { keyPath: 'id' });
      db.createObjectStore('orders', { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function cleanImages(store, images) {
  const [rows, keys] = await Promise.all([result(store.getAll()), result(images.getAllKeys())]);
  for (const id of orphanIds(rows, keys)) images.delete(id);
}

function registerImages(row, photos, insert) {
  const { imageIds, added, removed } = imageChanges(row.imageIds, photos);
  insert(added);
  row.imageIds = imageIds;
  return removed.length > 0;
}

export function indexedRecipes() {
  async function run(mode, operation, stores = ['recipes', 'images']) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(stores, mode);
      const committed = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      try {
        const value = await operation(...stores.map(name => tx.objectStore(name)));
        await committed;
        return value;
      } catch (error) {
        // 同步异常（如结构化克隆失败）也必须撤销已入队的写入。
        try { tx.abort(); } catch { /* 事务可能已自动中止 */ }
        await committed.catch(() => {});
        throw error;
      }
    } finally {
      db.close();
    }
  }

  return {
    replaceAll(snapshot) {
      const data = structuredClone(snapshot);
      return run('readwrite', (...stores) => {
        for (const store of stores) {
          store.clear();
          for (const row of data[store.name]) store.add(row);
        }
      }, ['recipes', 'images', 'orders']);
    },
    snapshot: () => run('readonly', async (...stores) => {
      const [recipes, images, orders] = await Promise.all(stores.map(store => result(store.getAll())));
      return { recipes, images, orders };
    }, ['recipes', 'images', 'orders']),
    orders: () => run('readonly', async store => {
      const rows = await result(store.getAll());
      return rows.sort(newestFirst);
    }, ['orders']),
    async submitOrder(selection, details) {
      const draft = makeOrder(selection, details);
      return run('readwrite', async store => {
        const order = timestampOrder(draft, await result(store.getAll()));
        await result(store.add(order));
        return order;
      }, ['orders']);
    },
    removeOrder: id => run('readwrite', store => result(store.delete(id)), ['orders']),
    list: () => run('readonly', async store => (await result(store.index('createdAt').getAll())).reverse()),
    get: id => run('readonly', store => result(store.get(id))),
    image: id => run('readonly', (_, images) => result(images.get(id))),
    add(name, fields = {}, photos = []) {
      const values = recipeFields(fields);
      const draft = structuredClone(photos);
      return run('readwrite', async (store, images) => {
        // 在同一写事务中分配时间，避免多个窗口同时创建时读到同一个旧值。
        const last = await result(store.index('createdAt').openKeyCursor(null, 'prev'));
        const row = create(name, last?.key ?? 0, values);
        registerImages(row, draft, added => added.forEach(photo => images.add(photo)));
        await result(store.add(row));
        return row;
      });
    },
    ...edits((id, patch, photos) => run('readwrite', async (store, images) => {
      const row = changed(await result(store.get(id)), patch);
      const removed = photos && registerImages(row, photos, added => added.forEach(photo => images.add(photo)));
      await result(store.put(row));
      if (removed) await cleanImages(store, images);
      return row;
    })),
    remove: id => run('readwrite', async (store, images) => {
      await result(store.delete(id));
      await cleanImages(store, images);
    }),
  };
}
