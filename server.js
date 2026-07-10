import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 6000 is on the browser blocked-port list (X11), so it is unreachable from
// Chrome/Firefox/Safari with ERR_UNSAFE_PORT. 6001 is the nearest safe port.
const PORT = parseInt(process.env.PORT || '6001', 10);
const BOOKMARKS_FILE = path.join(__dirname, 'bookmarks.json');

const DEFAULT_BOOKMARKS = [
  {
    id: 'b1',
    title: 'PapaStuff',
    url: 'http://hpenvy',
    tags: ['home', 'papa'],
    notes: 'App launcher / landing page',
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'b2',
    title: 'Immich',
    url: 'http://hpenvy:2283',
    tags: ['photos', 'papa'],
    notes: '',
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'b3',
    title: 'Jellyfin',
    url: 'http://hpenvy:8096',
    tags: ['media', 'papa'],
    notes: '',
    createdAt: '2026-01-01T00:00:00.000Z'
  }
];

function loadBookmarks() {
  try {
    if (!fs.existsSync(BOOKMARKS_FILE)) {
      saveBookmarks(DEFAULT_BOOKMARKS);
      return DEFAULT_BOOKMARKS;
    }
    const parsed = JSON.parse(fs.readFileSync(BOOKMARKS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : DEFAULT_BOOKMARKS;
  } catch (err) {
    console.error('Failed to load bookmarks:', err);
    return DEFAULT_BOOKMARKS;
  }
}

function saveBookmarks(bookmarks) {
  const tmp = `${BOOKMARKS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(bookmarks, null, 2));
  fs.renameSync(tmp, BOOKMARKS_FILE);
}

function normalizeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    return new URL(withScheme).href;
  } catch {
    return null;
  }
}

function normalizeTags(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  for (const tag of raw) {
    const clean = String(tag).trim().toLowerCase();
    if (clean) seen.add(clean);
  }
  return [...seen];
}

// Returns { bookmark } or { error } so the routes can report a 400 with a reason.
function validate(body) {
  const title = String(body?.title || '').trim();
  if (!title) return { error: 'title is required' };

  const url = normalizeUrl(body?.url);
  if (!url) return { error: 'a valid url is required' };

  return {
    bookmark: {
      title,
      url,
      tags: normalizeTags(body?.tags),
      notes: String(body?.notes || '').trim()
    }
  };
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/bookmarks', (req, res) => {
  res.json(loadBookmarks());
});

app.post('/api/bookmarks', (req, res) => {
  const { bookmark, error } = validate(req.body);
  if (error) return res.status(400).json({ error });

  const created = {
    id: crypto.randomUUID(),
    ...bookmark,
    createdAt: new Date().toISOString()
  };

  const bookmarks = loadBookmarks();
  bookmarks.push(created);
  saveBookmarks(bookmarks);
  res.status(201).json(created);
});

app.put('/api/bookmarks/:id', (req, res) => {
  const { bookmark, error } = validate(req.body);
  if (error) return res.status(400).json({ error });

  const bookmarks = loadBookmarks();
  const index = bookmarks.findIndex(b => b.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'not found' });

  const updated = { ...bookmarks[index], ...bookmark };
  bookmarks[index] = updated;
  saveBookmarks(bookmarks);
  res.json(updated);
});

app.delete('/api/bookmarks/:id', (req, res) => {
  const bookmarks = loadBookmarks();
  const remaining = bookmarks.filter(b => b.id !== req.params.id);
  if (remaining.length === bookmarks.length) return res.status(404).json({ error: 'not found' });

  saveBookmarks(remaining);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`\n  PapaBookmarks running on http://localhost:${PORT}\n`);
}).on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nERROR: port ${PORT} is already in use. Try PORT=6002 ./start.sh\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
