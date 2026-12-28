const pages = new Map([
  ['#/new', '新增菜谱'], ['#/order', '点菜模式'],
  ['#/orders', '点菜单'], ['#/settings', '设置'], ['#/me', '我'],
]);

export function recipePath(id) {
  return `#/recipe/${id}`;
}

export function route(hash) {
  const recipe = /^#\/recipe\/([^/]+)(\/edit)?$/.exec(hash);
  if (recipe) return { title: recipe[2] ? '编辑菜谱' : '菜谱详情', id: recipe[1], editing: Boolean(recipe[2]) };
  if (pages.has(hash)) return { title: pages.get(hash) };
  return { title: '首页', home: true };
}
