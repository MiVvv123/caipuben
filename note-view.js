import { localDate, newestFirst, noteError } from './notes.js';

export function showNotes(section, recipe, recipes, trackWrite, resumeUpdate) {
  const write = section.querySelector('.write-note');
  const editor = section.querySelector('.note-editor');
  const list = section.querySelector('.note-list');
  const alert = section.querySelector('[role="alert"]');

  function lock(locked) {
    write.disabled = locked;
    for (const button of list.querySelectorAll('button')) button.disabled = locked;
  }

  function close() {
    editor.replaceChildren();
    alert.textContent = '';
    lock(false);
    resumeUpdate();
  }

  async function commit(operation) {
    lock(true);
    for (const input of editor.querySelectorAll('input, textarea, button')) input.disabled = true;
    try {
      const saved = await trackWrite(operation);
      if (!section.isConnected) return;
      display(saved.notes);
      close();
    } catch {
      alert.textContent = '心得操作失败，请重试。';
      for (const input of editor.querySelectorAll('input, textarea, button')) input.disabled = false;
      if (!editor.childElementCount) lock(false);
    }
  }

  function edit(note) {
    lock(true);
    alert.textContent = '';
    const form = document.getElementById('note-editor').content.firstElementChild.cloneNode(true);
    const { date, text } = form.elements;
    date.value = note?.date ?? localDate();
    text.value = note?.text ?? '';
    form.querySelector('[type="button"]').onclick = close;
    form.onsubmit = event => {
      event.preventDefault();
      const draft = { id: note?.id, date: date.value, text: text.value };
      alert.textContent = noteError(draft.date, draft.text);
      if (!alert.textContent) commit(() => recipes.saveNote(recipe.id, draft));
    };
    editor.replaceChildren(form);
    text.focus();
  }

  function display(notes) {
    list.replaceChildren();
    for (const note of newestFirst(notes)) {
      const item = document.getElementById('note').content.firstElementChild.cloneNode(true);
      item.querySelector('time').textContent = note.date;
      item.querySelector('p').textContent = note.text;
      item.querySelector('.edit-note').onclick = () => edit(note);
      item.querySelector('.delete-note').onclick = () => {
        if (confirm('确定删除这条心得吗？')) commit(() => recipes.removeNote(recipe.id, note.id));
      };
      list.append(item);
    }
  }

  write.onclick = () => edit();
  display(recipe.notes);
}
