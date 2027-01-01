export function localDate(now = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date;
}

export function newestFirst(notes) {
  // 存储顺序为新写在前，稳定排序让同日编辑不改变先后。
  return [...notes].sort((a, b) => b.date.localeCompare(a.date));
}

export function noteError(date, text) {
  if (!validDate(date)) return '请输入有效日期';
  if (!text.trim()) return '请输入心得';
  return '';
}

export function saveNote(notes, { id, date, text }) {
  const error = noteError(date, text);
  if (error) throw new Error(error);
  const note = { id: id ?? crypto.randomUUID(), date, text: text.trim() };
  if (id === undefined) return [note, ...notes];
  if (!notes.some(item => item.id === id)) throw new Error('心得不存在');
  return notes.map(item => item.id === id ? note : item);
}
