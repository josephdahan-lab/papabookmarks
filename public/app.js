const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const search = document.getElementById('search');
const tagFilters = document.getElementById('tag-filters');
const themeBtn = document.getElementById('theme-btn');
const addBtn = document.getElementById('add-btn');

const modal = document.getElementById('modal');
const form = document.getElementById('form');
const modalTitle = document.getElementById('modal-title');
const formError = document.getElementById('form-error');
const cancelBtn = document.getElementById('cancel-btn');

// Reached by id, not via form.<name>: HTMLElement already defines `title`, which
// shadows the form's named-element lookup and would yield a string, not the input.
const fTitle = document.getElementById('f-title');
const fUrl = document.getElementById('f-url');
const fTags = document.getElementById('f-tags');
const fNotes = document.getElementById('f-notes');

let bookmarks = [];
let activeTags = new Set();
let editingId = null;

/* ---------- data ---------- */

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

async function load() {
  bookmarks = await api('GET', '/api/bookmarks');
  render();
}

/* ---------- rendering ---------- */

function visibleBookmarks() {
  const q = search.value.trim().toLowerCase();
  return bookmarks.filter(b => {
    const matchesTags = [...activeTags].every(tag => b.tags.includes(tag));
    if (!matchesTags) return false;
    if (!q) return true;
    return [b.title, b.url, b.notes].some(field => field.toLowerCase().includes(q));
  });
}

function renderTagFilters() {
  const counts = new Map();
  for (const b of bookmarks) {
    for (const tag of b.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
  }

  tagFilters.replaceChildren();
  const sorted = [...counts.keys()].sort();
  for (const tag of sorted) {
    const chip = document.createElement('button');
    chip.className = 'tag-chip' + (activeTags.has(tag) ? ' active' : '');
    chip.textContent = `${tag} (${counts.get(tag)})`;
    chip.addEventListener('click', () => {
      if (activeTags.has(tag)) activeTags.delete(tag);
      else activeTags.add(tag);
      render();
    });
    tagFilters.append(chip);
  }
}

function renderCard(bookmark) {
  const card = document.createElement('article');
  card.className = 'card';

  const title = document.createElement('h2');
  title.className = 'card-title';
  const link = document.createElement('a');
  link.href = bookmark.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = bookmark.title;
  title.append(link);

  const url = document.createElement('p');
  url.className = 'card-url';
  url.textContent = bookmark.url;

  const actions = document.createElement('div');
  actions.className = 'card-actions';

  const editBtn = document.createElement('button');
  editBtn.className = 'mini-btn';
  editBtn.title = 'Edit';
  editBtn.textContent = '✎';
  editBtn.addEventListener('click', () => openModal(bookmark));

  const delBtn = document.createElement('button');
  delBtn.className = 'mini-btn delete';
  delBtn.title = 'Delete';
  delBtn.textContent = '✕';
  delBtn.addEventListener('click', () => remove(bookmark));

  actions.append(editBtn, delBtn);
  card.append(actions, title, url);

  if (bookmark.notes) {
    const notes = document.createElement('p');
    notes.className = 'card-notes';
    notes.textContent = bookmark.notes;
    card.append(notes);
  }

  if (bookmark.tags.length) {
    const tags = document.createElement('div');
    tags.className = 'card-tags';
    for (const tag of bookmark.tags) {
      const el = document.createElement('span');
      el.className = 'card-tag';
      el.textContent = tag;
      tags.append(el);
    }
    card.append(tags);
  }

  return card;
}

function render() {
  renderTagFilters();

  const visible = visibleBookmarks();
  grid.replaceChildren(...visible.map(renderCard));

  const filtering = search.value.trim() || activeTags.size;
  empty.hidden = visible.length > 0;
  empty.textContent = filtering
    ? 'No bookmarks match those filters.'
    : 'No bookmarks yet. Hit + Add to create one.';
}

/* ---------- create / edit / delete ---------- */

function openModal(bookmark) {
  editingId = bookmark?.id ?? null;
  modalTitle.textContent = bookmark ? 'Edit bookmark' : 'Add bookmark';
  fTitle.value = bookmark?.title ?? '';
  fUrl.value = bookmark?.url ?? '';
  fTags.value = bookmark?.tags.join(', ') ?? '';
  fNotes.value = bookmark?.notes ?? '';
  formError.hidden = true;
  modal.hidden = false;
  fTitle.focus();
}

function closeModal() {
  modal.hidden = true;
  editingId = null;
  form.reset();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const payload = {
    title: fTitle.value,
    url: fUrl.value,
    tags: fTags.value.split(',').map(t => t.trim()).filter(Boolean),
    notes: fNotes.value
  };

  try {
    if (editingId) await api('PUT', `/api/bookmarks/${editingId}`, payload);
    else await api('POST', '/api/bookmarks', payload);
    closeModal();
    await load();
  } catch (err) {
    formError.textContent = err.message;
    formError.hidden = false;
  }
});

async function remove(bookmark) {
  if (!confirm(`Delete "${bookmark.title}"?`)) return;
  await api('DELETE', `/api/bookmarks/${bookmark.id}`);
  await load();
}

addBtn.addEventListener('click', () => openModal(null));
cancelBtn.addEventListener('click', closeModal);
search.addEventListener('input', render);

modal.addEventListener('click', (event) => {
  if (event.target === modal) closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !modal.hidden) closeModal();
});

/* ---------- theme ---------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeBtn.textContent = theme === 'light' ? '☀️' : '🌙';
  themeBtn.title = theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
}

applyTheme(localStorage.getItem('papabookmarks-theme') || 'dark');

themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  applyTheme(next);
  localStorage.setItem('papabookmarks-theme', next);
});

load().catch(err => {
  empty.hidden = false;
  empty.textContent = `Failed to load bookmarks: ${err.message}`;
});
