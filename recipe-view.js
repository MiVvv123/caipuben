import { parseSource, suggestions, tags } from './fields.js';

function element(type, text) {
  const node = document.createElement(type);
  node.textContent = text;
  return node;
}

function chip(label, action) {
  const button = element('button', label);
  button.type = 'button';
  button.onclick = action;
  return button;
}

function editTags(form, initial, available) {
  const input = form.elements.namedItem('tag');
  const selected = form.querySelector('.selected');
  const choices = form.querySelector('.suggestions');
  let values = [...initial];

  function add(value) {
    values = tags([...values, value]);
    input.value = '';
    input.focus();
    render();
  }

  function render() {
    selected.replaceChildren(...values.map(tag => chip(`${tag} ×`, () => {
      values = values.filter(value => value !== tag);
      render();
    })));
    const matches = suggestions(available, values, input.value);
    choices.replaceChildren(...matches.map(tag => chip(tag, () => add(tag))));
  }

  form.querySelector('.tag-entry button').onclick = () => add(input.value);
  input.oninput = render;
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      add(input.value);
    }
  };
  render();
  return () => [...values, input.value];
}

function clone(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

function ingredientInputs(item) {
  return { food: item.querySelector('[name="food"]'), quantity: item.querySelector('[name="amount"]') };
}

export function editFields(form, row, available) {
  const source = form.elements.namedItem('sourceUrl');
  source.value = row?.sourceUrl ?? '';
  source.oninput = () => {
    form.querySelector('#source-warning').hidden = parseSource(source.value) !== null;
  };
  const readTags = editTags(form, row?.tagList ?? [], available);
  const ingredients = form.querySelector('.ingredients');
  const steps = form.querySelector('.steps');

  function addIngredient({ name = '', amount = '' } = {}) {
    const item = clone('ingredient');
    const { food, quantity } = ingredientInputs(item);
    food.value = name;
    quantity.value = amount;
    item.querySelector('button').onclick = () => item.remove();
    ingredients.append(item);
    return food;
  }

  function addStep(value = '') {
    const item = clone('step');
    const input = item.querySelector('textarea');
    input.value = value;
    item.querySelector('.up').onclick = () => item.previousElementSibling?.before(item);
    item.querySelector('.down').onclick = () => item.nextElementSibling?.after(item);
    item.querySelector('.remove').onclick = () => item.remove();
    steps.append(item);
    return input;
  }

  for (const ingredient of row?.ingredients ?? []) addIngredient(ingredient);
  for (const step of row?.steps ?? []) addStep(step);
  if (!ingredients.childElementCount) addIngredient();
  if (!steps.childElementCount) addStep();
  form.querySelector('.add-ingredient').onclick = () => addIngredient().focus();
  form.querySelector('.add-step').onclick = () => addStep().focus();

  return () => ({
    sourceUrl: source.value,
    tagList: readTags(),
    ingredients: [...ingredients.children].map(item => {
      const { food, quantity } = ingredientInputs(item);
      return { name: food.value, amount: quantity.value };
    }),
    steps: [...steps.querySelectorAll('textarea')].map(input => input.value),
  });
}

export function showFields(container, row) {
  const source = parseSource(row.sourceUrl);
  if (source?.sourceUrl) {
    const link = element('a', `${source.sourcePlatform} · 查看原帖`);
    link.href = source.sourceUrl;
    link.target = '_blank';
    link.rel = 'noopener';
    container.append(link);
  }
  if (row.tagList.length) {
    const group = document.createElement('div');
    group.className = 'chips';
    group.append(...row.tagList.map(tag => element('span', tag)));
    container.append(group);
  }
  if (row.ingredients.length) {
    const list = document.createElement('ul');
    for (const { name, amount } of row.ingredients) list.append(element('li', [name, amount].filter(Boolean).join(' · ')));
    container.append(element('h2', '食材'), list);
  }
  if (row.steps.length) {
    const list = document.createElement('ol');
    for (const step of row.steps) list.append(element('li', step));
    container.append(element('h2', '做法步骤'), list);
  }
}
