const platforms = new Map([
  ['xiaohongshu.com', '小红书'], ['xhslink.com', '小红书'],
  ['douyin.com', '抖音'], ['iesdouyin.com', '抖音'],
]);

// 空值表示主动清除；null 表示输入无效，不覆盖已有来源。
export function parseSource(value = '') {
  const sourceUrl = value.trim();
  if (!sourceUrl) return { sourceUrl: '', sourcePlatform: '' };
  if (!/^https?:\/\/[^/?#]/i.test(sourceUrl) || /[\s\\]/u.test(sourceUrl)) return null;
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/\.$/, '');
  if (host.split('.').includes('')) return null;
  for (const [domain, platform] of platforms) {
    if (host === domain || host.endsWith(`.${domain}`)) return { sourceUrl, sourcePlatform: platform };
  }
  return { sourceUrl, sourcePlatform: '其他' };
}

export function tags(values) {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

export function suggestions(available, selected, query) {
  const term = query.trim().toLowerCase();
  return available.filter(tag => !selected.includes(tag) && tag.toLowerCase().includes(term));
}

export function recipeFields(fields) {
  // 仅改名时不替换其他字段；提交整个编辑表单时允许主动清空。
  if (fields === undefined) return {};
  const { sourceUrl, tagList = [], ingredients = [], steps = [] } = fields;
  return {
    ...parseSource(sourceUrl),
    tagList: tags(tagList),
    ingredients: ingredients.map(({ name, amount }) => ({ name: name.trim(), amount: amount.trim() }))
      .filter(item => item.name || item.amount),
    steps: steps.map(step => step.trim()).filter(Boolean),
  };
}
