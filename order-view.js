import { orderSummary } from './orders.js';
import { showPhoto } from './photo-view.js';

function clone(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

export function receipt(order) {
  const item = clone('receipt');
  const text = orderSummary(order);
  const time = item.querySelector('time');
  time.dateTime = new Date(order.createdAt).toISOString();
  time.textContent = new Date(order.createdAt).toLocaleString('zh-CN');
  item.querySelector('.summary').textContent = text;
  item.querySelector('.copy').onclick = async () => {
    const status = item.querySelector('[role="status"]');
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = '已复制';
    } catch {
      status.textContent = '请长按上方文字复制';
    }
  };
  return item;
}

export function chooseDishes(form, rows, recipes, trackWrite, submitted) {
  const grid = form.querySelector('.grid');
  const submit = form.querySelector('.order-submit');
  const { requester, custom, note } = form.elements;
  const chosen = new Set();
  for (const row of rows) {
    const item = clone('dish');
    item.querySelector('strong').textContent = row.name;
    item.querySelector('small').textContent = row.tagList.map(tag => `#${tag}`).join('  ');
    const checkbox = item.querySelector('input');
    checkbox.onchange = () => {
      if (checkbox.checked) chosen.add(row);
      else chosen.delete(row);
      submit.textContent = `已选 ${chosen.size} 道 · 提交点菜`;
      submit.disabled = !chosen.size;
    };
    grid.append(item);
    showPhoto(item.querySelector('img'), row.imageIds[0], recipes);
  }
  requester.onchange = () => {
    custom.hidden = requester.value !== 'custom';
    if (!custom.hidden) custom.focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || !chosen.size) return;
    const who = requester.value === 'custom' ? custom.value : requester.value;
    for (const control of form.elements) control.disabled = true;
    try {
      const order = await trackWrite(() => recipes.submitOrder([...chosen], { requester: who, note: note.value }));
      if (form.isConnected) submitted(order);
    } catch {
      for (const control of form.elements) control.disabled = false;
      form.querySelector('[role="alert"]').textContent = '点菜单保存失败，请重试。';
    }
  };
}

export function showHistory(main, orders, recipes, trackWrite) {
  const list = main.querySelector('.history');
  const empty = main.querySelector('.no-orders');
  empty.hidden = orders.length > 0;
  for (const order of orders) {
    const item = receipt(order);
    const remove = document.createElement('button');
    remove.textContent = '删除';
    remove.onclick = async () => {
      if (!confirm('确定删除这条点菜单吗？')) return;
      remove.disabled = true;
      try {
        await trackWrite(() => recipes.removeOrder(order.id));
        item.remove();
        empty.hidden = list.childElementCount > 0;
      } catch {
        remove.disabled = false;
        item.querySelector('[role="alert"]').textContent = '删除失败，请重试。';
      }
    };
    item.append(remove);
    list.append(item);
  }
}
