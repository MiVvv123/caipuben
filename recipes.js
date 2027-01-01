import { recipeFields } from './fields.js';
import { saveNote } from './notes.js';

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
    update(id, name, fields) {
      const values = recipeFields(fields);
      return modify(id, () => ({ ...values, name: recipeName(name) }));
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

export function memoryRecipes(initial = []) {
  const rows = new Map(structuredClone(initial).map(row => [row.id, row]));
  function save(row) {
    rows.set(row.id, row);
    return structuredClone(row);
  }
  return {
    async list() { return structuredClone([...rows.values()]).sort((a, b) => b.createdAt - a.createdAt); },
    async get(id) { return structuredClone(rows.get(id)); },
    async add(name, fields = {}) {
      let latest = 0;
      for (const row of rows.values()) latest = Math.max(latest, row.createdAt);
      return save(create(name, latest, recipeFields(fields)));
    },
    ...edits(async (id, patch) => save(changed(rows.get(id), patch))),
    async remove(id) { rows.delete(id); },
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

export function indexedRecipes() {
  async function run(mode, operation) {
    const db = await openDatabase();
    try {
      const tx = db.transaction('recipes', mode);
      const committed = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      const [value] = await Promise.all([operation(tx.objectStore('recipes')), committed]);
      return value;
    } finally {
      db.close();
    }
  }

  return {
    list: () => run('readonly', async store => (await result(store.index('createdAt').getAll())).reverse()),
    get: id => run('readonly', store => result(store.get(id))),
    add(name, fields = {}) {
      const values = recipeFields(fields);
      return run('readwrite', async store => {
        // 在同一写事务中分配时间，避免多个窗口同时创建时读到同一个旧值。
        const last = await result(store.index('createdAt').openKeyCursor(null, 'prev'));
        const row = create(name, last?.key ?? 0, values);
        await result(store.add(row));
        return row;
      });
    },
    ...edits((id, patch) => run('readwrite', async store => {
      const row = changed(await result(store.get(id)), patch);
      await result(store.put(row));
      return row;
    })),
    remove: id => run('readwrite', store => result(store.delete(id))),
  };
}
