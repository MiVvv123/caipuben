export function makeOrder(selection, { requester = '', note = '' } = {}) {
  if (!selection.length) throw new Error('请先选择菜品');
  return {
    id: crypto.randomUUID(), requester: requester.trim(), note: note.trim(),
    items: selection.map(({ id, name }) => ({ recipeId: id, name })),
  };
}

export function timestampOrder(order, previous) {
  let createdAt = Date.now();
  for (const row of previous) createdAt = Math.max(createdAt, row.createdAt + 1);
  return { ...order, createdAt };
}

export function orderSummary({ requester, note, items }) {
  const lines = [requester ? `${requester}点的菜` : '点菜单'];
  items.forEach(({ name }, index) => lines.push(`${index + 1}. ${name}`));
  if (note) lines.push(`备注：${note}`);
  return lines.join('\n');
}
