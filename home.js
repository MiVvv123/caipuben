import { tags } from './fields.js';
import { recipePath } from './route.js';
import { showPhoto } from './photo-view.js';
import { startCarousel } from './carousel.js';

const chinese = new Intl.Collator('zh-CN');
let filters = {};

export function resetFilters() {
  filters = {};
}

export function findRecipes(rows, { query = '', selected = [], sort = 'recent' } = {}) {
  const term = query.trim().toLowerCase();
  const matches = value => value.toLowerCase().includes(term);
  return rows.filter(row => selected.every(tag => row.tagList.includes(tag)) &&
    (!term || matches(row.name) || row.tagList.some(matches) || row.ingredients.some(item => matches(item.name))))
    .sort((a, b) => sort === 'name' ? chinese.compare(a.name, b.name) : b.createdAt - a.createdAt);
}

function cardFor(row) {
  const card = document.getElementById('card').content.firstElementChild.cloneNode(true);
  card.href = recipePath(row.id);
  card.querySelector('strong').textContent = row.name;
  card.querySelector('small').textContent = row.tagList.map(tag => `#${tag}`).join('  ');
  return card;
}

export function browseHome(main, rows, recipes) {
  const grid = main.querySelector('.grid');
  const search = main.querySelector('[type="search"]');
  const order = main.querySelector('select');
  const strip = main.querySelector('.filters');
  const empty = main.querySelector('.no-results');
  const available = tags(rows.flatMap(row => row.tagList));
  const selected = new Set(filters.selected?.filter(tag => available.includes(tag)));
  search.value = filters.query ?? '';
  order.value = filters.sort ?? 'recent';
  const cards = new Map();

  function refresh() {
    filters = { query: search.value, selected: [...selected], sort: order.value };
    for (const button of strip.children) button.setAttribute('aria-pressed', selected.has(button.textContent));
    const results = findRecipes(rows, filters);
    empty.hidden = results.length !== 0;
    grid.replaceChildren();
    for (const row of results) {
      const card = cards.get(row.id) ?? cardFor(row);
      grid.append(card);
      cards.set(row.id, card);
      const image = card.querySelector('img');
      if (!image.src.startsWith('blob:')) showPhoto(image, row.imageIds[0], recipes);
    }
  }

  for (const tag of available) {
    const button = document.createElement('button');
    button.textContent = tag;
    button.onclick = () => {
      if (!selected.delete(tag)) selected.add(tag);
      refresh();
    };
    strip.append(button);
  }
  search.oninput = order.onchange = refresh;
  empty.querySelector('button').onclick = () => {
    search.value = '';
    selected.clear();
    refresh();
    search.focus();
  };
  refresh();
  return startCarousel(main.querySelector('.carousel'), rows, (parent, row) => {
    const card = cardFor(row);
    parent.append(card);
    showPhoto(card.querySelector('img'), row.imageIds[0], recipes);
    return card;
  });
}
