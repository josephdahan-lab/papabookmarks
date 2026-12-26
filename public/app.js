const tableBody = document.getElementById('table-body');
const empty = document.getElementById('empty');
const search = document.getElementById('search');
const filterBar = document.getElementById('filter-bar');
const filterReset = document.getElementById('filter-reset');
const themeBtn = document.getElementById('theme-btn');
const addBtn = document.getElementById('add-btn');

const modal = document.getElementById('modal');
const form = document.getElementById('form');
const modalTitle = document.getElementById('modal-title');
const formError = document.getElementById('form-error');
const cancelBtn = document.getElementById('cancel-btn');

const fTitle = document.getElementById('f-title');
const fUrl = document.getElementById('f-url');
const fNotes = document.getElementById('f-notes');
const fSource = document.getElementById('f-source');
const fTopic = document.getElementById('f-topic');
const fTags = document.getElementById('f-tags');

let bookmarks = [];
let editingId = null;

/* ---------- quick paste parsing ----------
 * Phone share sheets (e.g. Google "Share") copy entries like:
 *   "Everett officers injured after cars rammed by stolen semi | FOX 13 Seattle https://share.google/K03FtTNuFGJn2JTn7"
 * i.e. "<title> | <source> <url>". Pasting that into Name or URL auto-splits it.
 */
function parseQuickPaste(text) {
  text = (text || '').trim();
  const urlMatch = text.match(/https?:\/\/\S+/);
  if (!urlMatch) return null;

  const url = urlMatch[0];
  const rest = (text.slice(0, urlMatch.index) + text.slice(urlMatch.index + url.length)).trim();
  if (!rest) return null;

  let title = rest;
  let source = '';
  const pipeIdx = rest.lastIndexOf('|');
  if (pipeIdx !== -1) {
    title = rest.slice(0, pipeIdx).trim();
    source = rest.slice(pipeIdx + 1).trim();
  }
  if (!title) return null;

  return { title, url, source };
}

function applyQuickPaste(parsed) {
  fTitle.value = parsed.title;
  fUrl.value = parsed.url;
  if (parsed.source) fSource.value = parsed.source;
  fNotes.focus();
}

function handleQuickPaste(event) {
  const clipboard = event.clipboardData || window.clipboardData;
  const parsed = clipboard && parseQuickPaste(clipboard.getData('text'));
  if (!parsed) return; // no accessible clipboard text — fall back to the input listener below
  event.preventDefault();
  applyQuickPaste(parsed);
}

// Some mobile browsers don't expose clipboardData in the paste event. As a
// fallback, once the browser's own paste lands, check whether the field now
// holds our compound format and split it after the fact.
function handleQuickPasteFallback(event) {
  if (event.inputType !== 'insertFromPaste') return;
  const parsed = parseQuickPaste(event.target.value);
  if (parsed) applyQuickPaste(parsed);
}

/* ---------- column filters ---------- */

const FILTER_COLS = [
  { key: 'source', label: 'Source' },
  { key: 'topic', label: 'Topic' },
  { key: 'tags', label: 'Tags', multi: true },
];

// per-column filter state. An empty `values` set means "All" (no filtering).
// `mode` ('any' | 'all') only matters for multi-value columns like tags.
const filters = {};
for (const col of FILTER_COLS) filters[col.key] = { values: new Set(), mode: 'any' };

function columnValues(bookmark, key) {
  if (key === 'tags') {
    return bookmark.tags && bookmark.tags.length ? bookmark.tags : ['(none)'];
  }
  if (key === 'topic') return [bookmark.topic || 'general'];
  return [String(bookmark[key] || '').trim() || '(none)'];
}

function columnOptionCounts(key) {
  const counts = new Map();
  for (const b of bookmarks) {
    for (const v of columnValues(b, key)) counts.set(v, (counts.get(v) || 0) + 1);
  }
  return counts;
}

function matchesColumnFilter(bookmark, key) {
  const spec = filters[key];
  if (!spec.values.size) return true;
  const vals = columnValues(bookmark, key);
  if (spec.mode === 'all') {
    return [...spec.values].every(v => vals.includes(v));
  }
  return vals.some(v => spec.values.has(v));
}

function anyFilterActive() {
  return FILTER_COLS.some(c => filters[c.key].values.size > 0);
}

function resetFilters() {
  for (const c of FILTER_COLS) {
    filters[c.key].values.clear();
    filters[c.key].mode = 'any';
  }
  render();
}
let currentSort = localStorage.getItem('papabookmarks-sort') || 'title';
let sortAsc = localStorage.getItem('papabookmarks-sort-asc') !== 'false';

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

/* ---------- sorting ---------- */

function sortBookmarks(list) {
  const dir = sortAsc ? 1 : -1;
  return list.slice().sort((a, b) => {
    if (currentSort === 'clicks') {
      return ((b.clicks || 0) - (a.clicks || 0)) * dir;
    }
    if (currentSort === 'date') {
      return (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0) * dir;
    }
    if (currentSort === 'source') {
      return (a.source || '').localeCompare(b.source || '', undefined, { sensitivity: 'base' }) * dir;
    }
    if (currentSort === 'topic') {
      return (a.topic || '').localeCompare(b.topic || '', undefined, { sensitivity: 'base' }) * dir;
    }
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) * dir;
  });
}

/* ---------- rendering ---------- */

function visibleBookmarks() {
  const q = search.value.trim().toLowerCase();
  const filtered = bookmarks.filter(b => {
    for (const c of FILTER_COLS) {
      if (!matchesColumnFilter(b, c.key)) return false;
    }
    if (!q) return true;
    return [b.title, b.url, b.notes, b.source, b.topic]
      .some(field => (field || '').toLowerCase().includes(q));
  });
  return sortBookmarks(filtered);
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric'
  });
}

/* Build the row of filter buttons once; each opens a checklist popover. */
function initFilterBar() {
  filterBar.replaceChildren();
  for (const col of FILTER_COLS) {
    const dd = document.createElement('div');
    dd.className = 'filter-dropdown';
    dd.dataset.col = col.key;

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'filter-toggle';
    toggle.innerHTML =
      `${col.label}: <span class="filter-summary">All</span> <span class="filter-caret">▾</span>`;
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      const willOpen = !dd.classList.contains('open');
      closeAllFilterMenus();
      if (willOpen) {
        dd.classList.add('open');
        populateFilterMenu(col);
      }
    });

    const menu = document.createElement('div');
    menu.className = 'filter-menu';
    menu.addEventListener('click', (event) => event.stopPropagation());

    dd.append(toggle, menu);
    filterBar.append(dd);
  }

  filterReset.addEventListener('click', resetFilters);
  document.addEventListener('click', closeAllFilterMenus);
}

function closeAllFilterMenus() {
  filterBar.querySelectorAll('.filter-dropdown.open')
    .forEach(dd => dd.classList.remove('open'));
}

function populateFilterMenu(col) {
  const dd = filterBar.querySelector(`.filter-dropdown[data-col="${col.key}"]`);
  const menu = dd.querySelector('.filter-menu');
  const spec = filters[col.key];
  const counts = columnOptionCounts(col.key);
  const names = [...counts.keys()].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }));

  menu.replaceChildren();

  const optSearch = document.createElement('input');
  optSearch.type = 'search';
  optSearch.className = 'filter-search';
  optSearch.placeholder = `Find ${col.label.toLowerCase()}…`;

  let modeWrap = null;
  if (col.multi) {
    modeWrap = document.createElement('div');
    modeWrap.className = 'filter-mode';
    for (const m of ['any', 'all']) {
      const lbl = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `${col.key}-mode`;
      radio.checked = spec.mode === m;
      radio.addEventListener('change', () => { spec.mode = m; render(); });
      lbl.append(radio, document.createTextNode(m === 'any' ? ' Match any' : ' Match all'));
      modeWrap.append(lbl);
    }
  }

  const optWrap = document.createElement('div');
  optWrap.className = 'filter-options';

  const allLbl = document.createElement('label');
  allLbl.className = 'filter-all';
  const allCb = document.createElement('input');
  allCb.type = 'checkbox';
  allCb.checked = spec.values.size === 0;
  allCb.addEventListener('change', () => {
    if (allCb.checked) {
      spec.values.clear();
      populateFilterMenu(col);
      render();
    } else {
      allCb.checked = true; // "All" is cleared by picking specific values, not unticked
    }
  });
  allLbl.append(allCb, document.createTextNode(' All'));
  optWrap.append(allLbl);

  for (const name of names) {
    const lbl = document.createElement('label');
    lbl.dataset.name = name.toLowerCase();
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = spec.values.has(name);
    cb.addEventListener('change', () => {
      if (cb.checked) spec.values.add(name);
      else spec.values.delete(name);
      allCb.checked = spec.values.size === 0;
      updateFilterSummary(col.key);
      render();
    });
    const text = document.createElement('span');
    text.className = 'filter-opt-label';
    text.textContent = name;
    const count = document.createElement('span');
    count.className = 'filter-opt-count';
    count.textContent = counts.get(name);
    lbl.append(cb, text, count);
    optWrap.append(lbl);
  }

  optSearch.addEventListener('input', () => {
    const q = optSearch.value.trim().toLowerCase();
    optWrap.querySelectorAll('label[data-name]').forEach(l => {
      l.hidden = q ? !l.dataset.name.includes(q) : false;
    });
  });

  const actions = document.createElement('div');
  actions.className = 'filter-menu-actions';
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'filter-clear';
  clearBtn.textContent = 'Clear';
  clearBtn.addEventListener('click', () => {
    spec.values.clear();
    populateFilterMenu(col);
    render();
  });
  const doneBtn = document.createElement('button');
  doneBtn.type = 'button';
  doneBtn.className = 'filter-done';
  doneBtn.textContent = 'Done';
  doneBtn.addEventListener('click', closeAllFilterMenus);
  actions.append(clearBtn, doneBtn);

  menu.append(optSearch);
  if (modeWrap) menu.append(modeWrap);
  menu.append(optWrap, actions);
  optSearch.focus();
}

function updateFilterSummary(key) {
  const dd = filterBar.querySelector(`.filter-dropdown[data-col="${key}"]`);
  if (!dd) return;
  const spec = filters[key];
  const col = FILTER_COLS.find(c => c.key === key);
  const summary = dd.querySelector('.filter-summary');
  dd.classList.toggle('active', spec.values.size > 0);

  if (!spec.values.size) {
    summary.textContent = 'All';
  } else if (spec.values.size === 1) {
    summary.textContent = [...spec.values][0];
  } else {
    const modeTag = col.multi ? ` · ${spec.mode}` : '';
    summary.textContent = `${spec.values.size} selected${modeTag}`;
  }
}

function renderFilterBar() {
  for (const c of FILTER_COLS) updateFilterSummary(c.key);
  filterReset.hidden = !anyFilterActive();
}

function renderSortHeaders() {
  document.querySelectorAll('.sortable').forEach(th => {
    const key = th.dataset.sort;
    const arrow = th.querySelector('.sort-arrow');
    if (key === currentSort) {
      th.classList.add('active');
      arrow.textContent = sortAsc ? '▲' : '▼';
    } else {
      th.classList.remove('active');
      arrow.textContent = '';
    }
  });
}

function renderRow(b) {
  const tr = document.createElement('tr');

  const tdName = document.createElement('td');
  tdName.className = 'col-name';
  const link = document.createElement('a');
  link.href = b.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = b.title;
  link.addEventListener('click', () => trackClick(b));
  tdName.append(link);

  const tdDesc = document.createElement('td');
  tdDesc.className = 'col-desc';
  tdDesc.textContent = b.notes || '';
  tdDesc.title = b.notes || '';

  const tdDate = document.createElement('td');
  tdDate.className = 'col-date';
  tdDate.textContent = fmtDate(b.createdAt);

  const tdSource = document.createElement('td');
  tdSource.className = 'col-source';
  tdSource.textContent = b.source || '';

  const tdClicks = document.createElement('td');
  tdClicks.className = 'col-clicks';
  tdClicks.textContent = b.clicks || 0;

  const tdTopic = document.createElement('td');
  tdTopic.className = 'col-topic';
  const badge = document.createElement('span');
  badge.className = 'topic-badge';
  badge.textContent = b.topic || 'general';
  tdTopic.append(badge);

  const tdActions = document.createElement('td');
  tdActions.className = 'col-actions';
  const actionsDiv = document.createElement('div');
  actionsDiv.className = 'row-actions';

  const editBtn = document.createElement('button');
  editBtn.className = 'mini-btn';
  editBtn.title = 'Edit';
  editBtn.textContent = '✎';
  editBtn.addEventListener('click', () => openModal(b));

  const delBtn = document.createElement('button');
  delBtn.className = 'mini-btn delete';
  delBtn.title = 'Delete';
  delBtn.textContent = '✕';
  delBtn.addEventListener('click', () => remove(b));

  actionsDiv.append(editBtn, delBtn);
  tdActions.append(actionsDiv);

  const tdTags = document.createElement('td');
  tdTags.className = 'col-tags';
  if (b.tags && b.tags.length) {
    for (const tag of b.tags) {
      const el = document.createElement('span');
      el.className = 'tag-pill';
      el.textContent = tag;
      tdTags.append(el);
    }
  }

  tr.append(tdName, tdDesc, tdDate, tdSource, tdClicks, tdTopic, tdTags, tdActions);
  return tr;
}

function render() {
  renderFilterBar();
  renderSortHeaders();

  const visible = visibleBookmarks();
  tableBody.replaceChildren(...visible.map(renderRow));

  const none = bookmarks.length === 0;
  document.getElementById('first').hidden = !none;
  empty.hidden = none || visible.length > 0;
  empty.textContent = 'No bookmarks match those filters.';
  document.getElementById('export-btn').hidden = none;
  document.querySelector('.toolbar').hidden = none;
  document.getElementById('count-line').textContent = `${bookmarks.length} ${bookmarks.length === 1 ? 'bookmark' : 'bookmarks'}, only yours`;

  document.getElementById('bookmark-table').hidden = visible.length === 0;
}

/* ---------- click tracking ---------- */

function trackClick(bookmark) {
  api('POST', `/api/bookmarks/${bookmark.id}/click`).then(data => {
    bookmark.clicks = data.clicks;
    if (currentSort === 'clicks') render();
  }).catch(() => {});
}

/* ---------- create / edit / delete ---------- */

function openModal(bookmark) {
  editingId = bookmark?.id ?? null;
  modalTitle.textContent = bookmark ? 'Edit bookmark' : 'Add bookmark';
  fTitle.value = bookmark?.title ?? '';
  fUrl.value = bookmark?.url ?? '';
  fNotes.value = bookmark?.notes ?? '';
  fSource.value = bookmark?.source ?? '';
  fTopic.value = bookmark?.topic ?? '';
  fTags.value = bookmark?.tags.join(', ') ?? '';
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
    notes: fNotes.value,
    source: fSource.value,
    topic: fTopic.value,
    tags: fTags.value.split(',').map(t => t.trim()).filter(Boolean),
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
  try {
    await api('DELETE', `/api/bookmarks/${bookmark.id}`);
  } catch (err) {
    showToast(`Couldn't delete "${bookmark.title}": ${err.message}`);
    return;
  }
  bookmarks = bookmarks.filter(b => b.id !== bookmark.id);
  render();
  showToast(`Deleted "${bookmark.title}"`, 'Undo', async () => {
    try {
      await api('POST', `/api/trash/${bookmark.id}/restore`);
      await load();
    } catch (err) {
      showToast(`Undo failed: ${err.message}`);
    }
  });
}

/* ---------- toast ---------- */

const toast = document.getElementById('toast');
const toastMsg = document.getElementById('toast-msg');
const toastAction = document.getElementById('toast-action');
let toastTimer = null;

function showToast(message, actionLabel, onAction) {
  clearTimeout(toastTimer);
  toastMsg.textContent = message;
  if (actionLabel && onAction) {
    toastAction.textContent = actionLabel;
    toastAction.hidden = false;
    toastAction.onclick = () => {
      clearTimeout(toastTimer);
      toast.hidden = true;
      onAction();
    };
  } else {
    toastAction.hidden = true;
    toastAction.onclick = null;
  }
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
}

/* ---------- trash ---------- */

const trashBtn = document.getElementById('trash-btn');
const trashModal = document.getElementById('trash-modal');
const trashList = document.getElementById('trash-list');
const trashEmpty = document.getElementById('trash-empty');
const trashCloseBtn = document.getElementById('trash-close');
const trashEmptyBtn = document.getElementById('trash-empty-btn');

async function renderTrash() {
  let items = [];
  try {
    items = await api('GET', '/api/trash');
  } catch (err) {
    trashList.replaceChildren();
    trashEmpty.hidden = false;
    trashEmpty.textContent = `Couldn't load trash: ${err.message}`;
    return;
  }

  trashEmpty.textContent = 'Trash is empty.';
  trashEmpty.hidden = items.length > 0;
  trashEmptyBtn.disabled = items.length === 0;
  trashList.replaceChildren();

  for (const b of items) {
    const row = document.createElement('div');
    row.className = 'trash-row';

    const info = document.createElement('div');
    info.className = 'trash-info';
    const name = document.createElement('span');
    name.className = 'trash-name';
    name.textContent = b.title;
    const meta = document.createElement('span');
    meta.className = 'trash-meta';
    meta.textContent = `${b.url} · deleted ${fmtDate(b.deletedAt)}`;
    meta.title = meta.textContent;
    info.append(name, meta);

    const actions = document.createElement('div');
    actions.className = 'trash-actions';

    const restoreBtn = document.createElement('button');
    restoreBtn.className = 'icon-btn';
    restoreBtn.textContent = 'Restore';
    restoreBtn.addEventListener('click', async () => {
      try {
        await api('POST', `/api/trash/${b.id}/restore`);
        await load();
        await renderTrash();
      } catch (err) {
        showToast(`Restore failed: ${err.message}`);
      }
    });

    const purgeBtn = document.createElement('button');
    purgeBtn.className = 'mini-btn delete';
    purgeBtn.title = 'Delete forever';
    purgeBtn.textContent = '✕';
    purgeBtn.addEventListener('click', async () => {
      try {
        await api('DELETE', `/api/trash/${b.id}`);
        await renderTrash();
      } catch (err) {
        showToast(`Delete failed: ${err.message}`);
      }
    });

    actions.append(restoreBtn, purgeBtn);
    row.append(info, actions);
    trashList.append(row);
  }
}

function openTrashModal() {
  trashModal.hidden = false;
  renderTrash();
}
function closeTrashModal() {
  trashModal.hidden = true;
}

trashBtn.addEventListener('click', openTrashModal);
trashCloseBtn.addEventListener('click', closeTrashModal);
trashModal.addEventListener('click', (event) => {
  if (event.target === trashModal) closeTrashModal();
});
trashEmptyBtn.addEventListener('click', async () => {
  if (!confirm('Permanently delete everything in the trash? This cannot be undone.')) return;
  try {
    await api('POST', '/api/trash/empty');
    await renderTrash();
  } catch (err) {
    showToast(`Empty trash failed: ${err.message}`);
  }
});

addBtn.addEventListener('click', () => openModal(null));
document.getElementById('first-add').addEventListener('click', () => openModal(null));
document.getElementById('first-import').addEventListener('click', () => openImportModal());
fetch('/papa-login/me').then(r => r.json()).then(me => { document.getElementById('admin-link').hidden = !(me.level === 'manage' || me.login === false); }).catch(() => {});
cancelBtn.addEventListener('click', closeModal);
fTitle.addEventListener('paste', handleQuickPaste);
fUrl.addEventListener('paste', handleQuickPaste);
fTitle.addEventListener('input', handleQuickPasteFallback);
fUrl.addEventListener('input', handleQuickPasteFallback);
search.addEventListener('input', render);

/* ---------- sorting ---------- */

document.querySelectorAll('.sortable').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (currentSort === key) {
      sortAsc = !sortAsc;
    } else {
      currentSort = key;
      sortAsc = key === 'title' || key === 'source' || key === 'topic';
    }
    localStorage.setItem('papabookmarks-sort', currentSort);
    localStorage.setItem('papabookmarks-sort-asc', sortAsc);
    render();
  });
});

/* ---------- modal dismiss ---------- */

modal.addEventListener('click', (event) => {
  if (event.target === modal) closeModal();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!modal.hidden) closeModal();
  else if (!trashModal.hidden) closeTrashModal();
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

/* ---------- export dropdown ---------- */

const exportBtn = document.getElementById('export-btn');
const exportMenu = document.getElementById('export-menu');

exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  exportMenu.hidden = !exportMenu.hidden;
});
document.addEventListener('click', () => { exportMenu.hidden = true; });

/* ---------- import ---------- */

const importBtn = document.getElementById('import-btn');
const importModal = document.getElementById('import-modal');
const importCancel = document.getElementById('import-cancel');
const importNext = document.getElementById('import-next');
const importFile = document.getElementById('import-file');
const importStepUpload = document.getElementById('import-step-upload');
const importStepMap = document.getElementById('import-step-map');
const importStepDone = document.getElementById('import-step-done');
const importMapping = document.getElementById('import-mapping');
const importPreviewHead = document.getElementById('import-preview-head');
const importPreviewBody = document.getElementById('import-preview-body');
const importRowCount = document.getElementById('import-row-count');
const importUploadError = document.getElementById('import-upload-error');
const importMapError = document.getElementById('import-map-error');
const importResult = document.getElementById('import-result');

let importData = null;

const BOOKMARK_FIELDS = [
  { key: 'title', label: 'Name', required: true },
  { key: 'url', label: 'URL', required: true },
  { key: 'notes', label: 'Description' },
  { key: 'source', label: 'Source' },
  { key: 'topic', label: 'Topic' },
  { key: 'tags', label: 'Tags' },
];

function guessMapping(columns) {
  const mapping = {};
  const hints = {
    title: ['title', 'name', 'bookmark', 'label', 'site'],
    url: ['url', 'link', 'href', 'address', 'uri', 'website'],
    notes: ['notes', 'description', 'desc', 'comment', 'memo'],
    source: ['source', 'origin', 'host', 'domain', 'server'],
    topic: ['topic', 'category', 'type', 'group', 'folder'],
    tags: ['tags', 'labels', 'keywords'],
  };
  for (const [field, words] of Object.entries(hints)) {
    for (const col of columns) {
      if (words.some(w => col.toLowerCase().includes(w))) {
        if (!mapping[field]) mapping[field] = col;
      }
    }
  }
  return mapping;
}

function openImportModal() {
  importData = null;
  importFile.value = '';
  importStepUpload.hidden = false;
  importStepMap.hidden = true;
  importStepDone.hidden = true;
  importNext.hidden = true;
  importUploadError.hidden = true;
  importMapError.hidden = true;
  importCancel.textContent = 'Cancel';
  importModal.hidden = false;
}

function closeImportModal() {
  importModal.hidden = true;
  importData = null;
}

function renderImportMapping(columns, guessed) {
  importMapping.innerHTML = '';
  for (const field of BOOKMARK_FIELDS) {
    const label = document.createElement('label');
    label.textContent = field.label + (field.required ? ' *' : '');
    const select = document.createElement('select');
    select.dataset.field = field.key;

    const none = document.createElement('option');
    none.value = '';
    none.textContent = field.required ? '— select —' : '— skip —';
    select.append(none);

    for (const col of columns) {
      const opt = document.createElement('option');
      opt.value = col;
      opt.textContent = col;
      if (guessed[field.key] === col) opt.selected = true;
      select.append(opt);
    }

    select.addEventListener('change', renderImportPreview);
    importMapping.append(label, select);
  }
}

function getMapping() {
  const mapping = {};
  importMapping.querySelectorAll('select').forEach(sel => {
    if (sel.value) mapping[sel.dataset.field] = sel.value;
  });
  return mapping;
}

function renderImportPreview() {
  if (!importData) return;
  const mapping = getMapping();
  const fields = BOOKMARK_FIELDS.filter(f => mapping[f.key]);

  importPreviewHead.innerHTML = '';
  for (const f of fields) {
    const th = document.createElement('th');
    th.textContent = f.label;
    importPreviewHead.append(th);
  }

  importPreviewBody.innerHTML = '';
  for (const row of importData.preview) {
    const tr = document.createElement('tr');
    for (const f of fields) {
      const td = document.createElement('td');
      td.textContent = row[mapping[f.key]] ?? '';
      td.title = row[mapping[f.key]] ?? '';
      tr.append(td);
    }
    importPreviewBody.append(tr);
  }
}

importFile.addEventListener('change', async () => {
  if (!importFile.files.length) return;
  const formData = new FormData();
  formData.append('file', importFile.files[0]);

  importUploadError.hidden = true;

  try {
    const res = await fetch('/api/import/preview', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    importData = data;
    importData.preview = data.rows.slice(0, 20);
    importRowCount.textContent = `(${data.totalRows} rows)`;

    const guessed = guessMapping(data.columns);
    renderImportMapping(data.columns, guessed);
    renderImportPreview();

    // the file of a browser needs no choosing of columns
    importMapping.hidden = !!data.browser;
    document.getElementById('import-map-hint').hidden = !!data.browser;
    importStepUpload.hidden = true;
    importStepMap.hidden = false;
    importNext.hidden = false;
  } catch (err) {
    importUploadError.textContent = err.message;
    importUploadError.hidden = false;
  }
});

importNext.addEventListener('click', async () => {
  const mapping = getMapping();
  if (!mapping.title || !mapping.url) {
    importMapError.textContent = 'Name and URL columns are required.';
    importMapError.hidden = false;
    return;
  }
  importMapError.hidden = true;
  importNext.disabled = true;
  importNext.textContent = 'Importing…';

  try {
    const res = await fetch('/api/import/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: importData.rows, mapping })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    importResult.textContent = `${result.imported} ${result.imported === 1 ? 'bookmark is' : 'bookmarks are'} in your list now.${result.skipped ? ` ${result.skipped} left out: they were already there, or have no web address.` : ''}`;
    importCancel.textContent = 'Close';

    importStepMap.hidden = true;
    importNext.hidden = true;
    importStepDone.hidden = false;
    await load();
  } catch (err) {
    importMapError.textContent = err.message;
    importMapError.hidden = false;
  } finally {
    importNext.disabled = false;
    importNext.textContent = 'Import';
  }
});

importBtn.addEventListener('click', openImportModal);
importCancel.addEventListener('click', closeImportModal);
importModal.addEventListener('click', (e) => { if (e.target === importModal) closeImportModal(); });

/* ---------- column resize ---------- */

function initColumnResize() {
  const table = document.getElementById('bookmark-table');
  const headers = table.querySelectorAll('thead th');

  headers.forEach(th => {
    const existing = th.querySelector('.col-resize-handle');
    if (existing) existing.remove();

    const handle = document.createElement('div');
    handle.className = 'col-resize-handle';
    th.append(handle);

    let startX, startW;

    function beginResize(pageX) {
      startX = pageX;
      startW = th.offsetWidth;
      handle.classList.add('active');
    }

    function resizeTo(pageX) {
      const delta = pageX - startX;
      const newW = Math.max(40, startW + delta);
      th.style.width = newW + 'px';
    }

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      beginResize(e.pageX);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      function onMove(ev) { resizeTo(ev.pageX); }
      function onUp() {
        handle.classList.remove('active');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    handle.addEventListener('touchstart', (e) => {
      e.stopPropagation();
      const touch = e.touches[0];
      beginResize(touch.pageX);

      function onMove(ev) {
        ev.preventDefault(); // block page scroll while dragging a handle
        resizeTo(ev.touches[0].pageX);
      }
      function onEnd() {
        handle.classList.remove('active');
        document.removeEventListener('touchmove', onMove);
        document.removeEventListener('touchend', onEnd);
        document.removeEventListener('touchcancel', onEnd);
      }

      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd);
      document.addEventListener('touchcancel', onEnd);
    }, { passive: true });
  });
}

initColumnResize();
initFilterBar();

load().catch(err => {
  empty.hidden = false;
  empty.textContent = `Failed to load bookmarks: ${err.message}`;
});
