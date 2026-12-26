import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { execFile, execFileSync } from 'child_process';
import multer from 'multer';
import XLSX from 'xlsx';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const VERSION = PKG.version;

const PORT = parseInt(process.env.PORT || '6001', 10);
const DATA = process.env.PAPABOOKMARKS_DATA || path.join(__dirname, 'data'); // people/<number of the person>/bookmarks.json and trash.json
const OLD = process.env.PAPABOOKMARKS_OLD || __dirname;                      // the one list of everybody, before 3.0
const EXPORT_CONFIG_FILE = path.join(__dirname, 'export_config.json');
const EXPORT_SCRIPT = path.join(__dirname, 'scripts', 'export_html.sh');

// The shared login of all Papa apps (see github papalogin).
const papa = createRequire(import.meta.url)('./papa-auth.cjs').create({
  app: 'papabookmarks', version: VERSION, people: true,
  view: [['POST', /^\/api\/bookmarks\/[^/]+\/click$/]],
  manage: [['*', '/admin.html'], ['*', /^\/api\/admin\//]],
  features: [
    ['POST', '/api/bookmarks', 'Add a bookmark'], ['PUT', /^\/api\/bookmarks\/[^/]+$/, 'Edit a bookmark'],
    ['POST', /^\/api\/bookmarks\/[^/]+\/click$/, 'Open a bookmark'], ['DELETE', /^\/api\/bookmarks\/[^/]+$/, 'Delete a bookmark'],
    ['POST', '/api/import/commit', 'Import'], ['GET', /^\/api\/export\//, 'Export'],
    ['POST', /^\/api\/trash\/[^/]+\/restore$/, 'Restore from the trash'], ['POST', '/api/admin/export-now', 'Back up now']
  ]
});

const upload = multer({ dest: path.join(__dirname, '.uploads'), limits: { fileSize: 10 * 1024 * 1024 } });

const TOPIC_HINTS = {
  'github.com': 'development',
  'gitlab.com': 'development',
  'stackoverflow.com': 'development',
  'reddit.com': 'social',
  'twitter.com': 'social',
  'x.com': 'social',
  'facebook.com': 'social',
  'instagram.com': 'social',
  'youtube.com': 'media',
  'netflix.com': 'media',
  'twitch.tv': 'media',
  'spotify.com': 'media',
  'wikipedia.org': 'reference',
  'docs.google.com': 'productivity',
  'drive.google.com': 'productivity',
  'notion.so': 'productivity',
  'trello.com': 'productivity',
  'amazon.com': 'shopping',
  'ebay.com': 'shopping',
  'news.ycombinator.com': 'tech news',
};

const SERVICE_TOPICS = {
  'immich': 'photos',
  'jellyfin': 'media',
  'plex': 'media',
  'sonarr': 'media',
  'radarr': 'media',
  'nextcloud': 'productivity',
  'gitea': 'development',
  'grafana': 'monitoring',
  'portainer': 'infrastructure',
  'homeassistant': 'home automation',
  'pihole': 'network',
  'adguard': 'network',
  'paperless': 'documents',
  'vaultwarden': 'security',
  'bitwarden': 'security',
};

function guessSource(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function guessTopic(url, title) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();

    for (const [domain, topic] of Object.entries(TOPIC_HINTS)) {
      if (host === domain || host.endsWith('.' + domain)) return topic;
    }

    const titleLower = (title || '').toLowerCase();
    for (const [service, topic] of Object.entries(SERVICE_TOPICS)) {
      if (titleLower.includes(service) || host.includes(service)) return topic;
    }

    if (u.port || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || !host.includes('.')) {
      return 'self-hosted';
    }

    return 'general';
  } catch {
    return 'general';
  }
}

function migrateBookmark(b) {
  if (!b.source) b.source = guessSource(b.url);
  if (!b.topic) b.topic = guessTopic(b.url, b.title);
  if (b.clicks === undefined) b.clicks = 0;
  return b;
}

/* ---------- Everybody's own list and trash bin ---------- */

// Nothing here yet is an empty list. A damaged file is an error: starting over with an empty list would lose everything.
function readList(who, name) {
  papa.adopt(DATA, who, dir => {
    for (const f of ['bookmarks.json', 'trash.json']) if (fs.existsSync(path.join(OLD, f)) && !fs.existsSync(path.join(dir, f))) { fs.copyFileSync(path.join(OLD, f), path.join(dir, f)); fs.chmodSync(path.join(dir, f), 0o600); }
  });
  let text;
  try { text = fs.readFileSync(path.join(papa.place(DATA, who), name), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new Error(`${name} is not a list`);
  return list;
}
function writeList(who, name, list) {
  const file = path.join(papa.home(DATA, who), name);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
const loadBookmarks = req => readList(req.papa, 'bookmarks.json').map(migrateBookmark);
const saveBookmarks = (req, bookmarks) => writeList(req.papa, 'bookmarks.json', bookmarks);
const loadTrash = req => readList(req.papa, 'trash.json');
const saveTrash = (req, trash) => writeList(req.papa, 'trash.json', trash);

// Addresses a bookmark may have. "javascript:" and "data:" ones would run in the page of whoever clicks them.
const SCHEMES = /^(https?|ftps?|sftp|ssh|smb|nfs|rtsp|vnc|rdp):$/;

function normalizeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    return SCHEMES.test(url.protocol) ? url.href : null;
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

function validate(body) {
  const title = String(body?.title || '').trim();
  if (!title) return { error: 'title is required' };

  const url = normalizeUrl(body?.url);
  if (!url) return { error: 'a valid url is required' };

  const source = String(body?.source || '').trim() || guessSource(url);
  const topic = String(body?.topic || '').trim() || guessTopic(url, title);

  return {
    bookmark: {
      title,
      url,
      tags: normalizeTags(body?.tags),
      notes: String(body?.notes || '').trim(),
      source,
      topic,
    }
  };
}

/* ---------- Export config ---------- */

function loadExportConfig() {
  try {
    if (fs.existsSync(EXPORT_CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(EXPORT_CONFIG_FILE, 'utf8'));
    }
  } catch {}
  return { destination: '/nas/Backup/Bookmarks', keep_days: 30, frequency: 'daily', cron_hour: 2, cron_minute: 0 };
}

function saveExportConfig(config) {
  const tmp = `${EXPORT_CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
  fs.renameSync(tmp, EXPORT_CONFIG_FILE);
}

function buildCronLine(config) {
  const h = config.cron_hour ?? 2;
  const m = config.cron_minute ?? 0;
  const freq = config.frequency || 'daily';
  let schedule;
  if (freq === 'hourly') schedule = `${m} * * * *`;
  else if (freq === 'weekly') schedule = `${m} ${h} * * 0`;
  else schedule = `${m} ${h} * * *`;
  return `${schedule} ${EXPORT_SCRIPT} >> ${path.join(__dirname, 'export.log')} 2>&1`;
}

function updateCron(config) {
  const marker = '# papabookmarks-export';
  const newLine = `${buildCronLine(config)} ${marker}`;
  let existing = '';
  try { existing = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: 'pipe', timeout: 10000 }); } catch (err) {
    // Only an empty crontab may be replaced: any other error would wipe the jobs of the other apps.
    if (!/no crontab for/i.test(String(err.stderr))) throw err;
  }
  const lines = existing.split('\n').filter(l => !l.includes(marker));
  lines.push(newLine);
  const final = lines.filter(l => l.trim() !== '').join('\n') + '\n';
  execFileSync('crontab', ['-'], { input: final, stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000 });
}

/* ---------- Express ---------- */

const app = express();
app.disable('x-powered-by');
app.use(papa.middleware);
app.use('/api/import/commit', express.json({ limit: '10mb' })); // all rows of the imported file
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// What PapaLogin shows on somebody's profile, and their part of "Download everything".
app.get('/api/mine', (req, res) => res.json({ counts: [[loadBookmarks(req).length, 'bookmark', 'bookmarks']] }));
app.get('/api/mine/export', (req, res) => res.json({ app: 'PapaBookmarks', bookmarks: loadBookmarks(req), trash: loadTrash(req) }));

app.get('/api/bookmarks', (req, res) => {
  res.json(loadBookmarks(req));
});

app.post('/api/bookmarks', (req, res) => {
  const { bookmark, error } = validate(req.body);
  if (error) return res.status(400).json({ error });

  const created = {
    id: crypto.randomUUID(),
    ...bookmark,
    clicks: 0,
    createdAt: new Date().toISOString()
  };

  const bookmarks = loadBookmarks(req);
  bookmarks.push(created);
  saveBookmarks(req, bookmarks);
  res.status(201).json(created);
});

app.put('/api/bookmarks/:id', (req, res) => {
  const { bookmark, error } = validate(req.body);
  if (error) return res.status(400).json({ error });

  const bookmarks = loadBookmarks(req);
  const index = bookmarks.findIndex(b => b.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'not found' });

  const updated = { ...bookmarks[index], ...bookmark };
  bookmarks[index] = updated;
  saveBookmarks(req, bookmarks);
  res.json(updated);
});

app.post('/api/bookmarks/:id/click', (req, res) => {
  const bookmarks = loadBookmarks(req);
  const bm = bookmarks.find(b => b.id === req.params.id);
  if (!bm) return res.status(404).json({ error: 'not found' });

  bm.clicks = (bm.clicks || 0) + 1;
  saveBookmarks(req, bookmarks);
  res.json({ clicks: bm.clicks });
});

app.delete('/api/bookmarks/:id', (req, res) => {
  const bookmarks = loadBookmarks(req);
  const target = bookmarks.find(b => b.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'not found' });

  const trash = loadTrash(req).filter(b => b.id !== target.id);
  trash.unshift({ ...target, deletedAt: new Date().toISOString() });
  saveTrash(req, trash);
  saveBookmarks(req, bookmarks.filter(b => b.id !== req.params.id));

  res.json({ ok: true });
});

/* ---------- Trash bin API ---------- */

app.get('/api/trash', (req, res) => {
  res.json(loadTrash(req));
});

app.post('/api/trash/:id/restore', (req, res) => {
  const trash = loadTrash(req);
  const index = trash.findIndex(b => b.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: 'not found' });

  const [entry] = trash.splice(index, 1);
  delete entry.deletedAt;

  const bookmarks = loadBookmarks(req);
  if (!bookmarks.some(b => b.id === entry.id)) {
    bookmarks.push(entry);
    saveBookmarks(req, bookmarks);
  }
  saveTrash(req, trash);
  res.json(entry);
});

app.delete('/api/trash/:id', (req, res) => {
  const trash = loadTrash(req);
  const remaining = trash.filter(b => b.id !== req.params.id);
  if (remaining.length === trash.length) return res.status(404).json({ error: 'not found' });

  saveTrash(req, remaining);
  res.json({ ok: true });
});

app.post('/api/trash/empty', (req, res) => {
  saveTrash(req, []);
  res.json({ ok: true });
});

/* ---------- Import ---------- */

// The file a browser makes with "Export bookmarks" (Chrome, Edge, Firefox and Safari all make the same kind).
const plainText = t => t.replace(/<[^>]*>/g, '').replace(/&#(x?)([0-9a-f]+);/gi, (all, x, n) => { try { return String.fromCodePoint(parseInt(n, x ? 16 : 10)); } catch { return all; } })
  .replace(/&(lt|gt|quot|apos|nbsp|amp);/g, (all, n) => ({ lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', amp: '&' })[n]).trim();
function browserRows(text) {
  const rows = [], folders = [];
  let next = '';
  for (const m of text.matchAll(/<H3([^>]*)>([^<]*)<\/H3>|<DL\b|<\/DL>|<A\s([^>]*)>([^<]*)<\/A>/gi)) {
    const tag = m[0].slice(0, 4).toLowerCase();
    // the outer folders ("Bookmarks bar") say nothing about what is in them
    if (tag.startsWith('<h3')) next = /PERSONAL_TOOLBAR_FOLDER|UNFILED_BOOKMARKS_FOLDER/i.test(m[1]) || /^(other|mobile) bookmarks$/i.test(m[2]) ? '' : plainText(m[2]);
    else if (tag.startsWith('<dl')) { folders.push(next); next = ''; }
    else if (tag === '</dl') folders.pop();
    else {
      const at = n => plainText((m[3].match(new RegExp(`\\b${n}\\s*=\\s*"([^"]*)"`, 'i')) || [])[1] || ''), url = at('HREF');
      if (/^https?:/i.test(url)) rows.push({ Name: plainText(m[4]) || url, URL: url, Topic: folders.filter(Boolean).pop() || '', Tags: at('TAGS') });
    }
  }
  return rows;
}

app.post('/api/import/preview', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file uploaded' });

  try {
    const file = fs.readFileSync(req.file.path);
    fs.unlinkSync(req.file.path);
    // Excel files start with PK or D0 CF; anything else is text (CSV), where accents need to be read as UTF-8
    const start = file.subarray(0, 2000).toString('utf8');
    if (/NETSCAPE-Bookmark-file|<DL[>\s]/i.test(start)) {
      const rows = browserRows(file.toString('utf8'));
      if (!rows.length) return res.status(400).json({ error: 'There are no bookmarks in this file.' });
      return res.json({ columns: ['Name', 'URL', 'Topic', 'Tags'], rows, totalRows: rows.length, browser: true });
    }
    const isExcel = file[0] === 0x50 && file[1] === 0x4b || file[0] === 0xd0 && file[1] === 0xcf;
    const workbook = isExcel ? XLSX.read(file) : XLSX.read(file.toString('utf8'), { type: 'string' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    if (!rows.length) return res.status(400).json({ error: 'file is empty or has no data rows' });

    const columns = Object.keys(rows[0]);
    const totalRows = rows.length;

    res.json({ columns, rows, totalRows, sheetName });
  } catch (err) {
    try { fs.unlinkSync(req.file.path); } catch {}
    res.status(400).json({ error: `Failed to parse file: ${err.message}` });
  }
});

app.post('/api/import/commit', (req, res) => {
  const { rows, mapping } = req.body;
  if (!Array.isArray(rows) || !mapping || typeof mapping !== 'object') return res.status(400).json({ error: 'rows and mapping are required' });

  const bookmarks = loadBookmarks(req);
  const existingUrls = new Set(bookmarks.map(b => b.url));
  let imported = 0;
  let skipped = 0;

  for (const row of rows) {
    const title = String(row[mapping.title] || '').trim();
    const rawUrl = String(row[mapping.url] || '').trim();
    if (!title || !rawUrl) { skipped++; continue; }

    const url = normalizeUrl(rawUrl);
    if (!url) { skipped++; continue; }
    if (existingUrls.has(url)) { skipped++; continue; }

    const notes = mapping.notes ? String(row[mapping.notes] || '').trim() : '';
    const source = mapping.source ? String(row[mapping.source] || '').trim() : '';
    const topic = mapping.topic ? String(row[mapping.topic] || '').trim() : '';
    const tagsRaw = mapping.tags ? String(row[mapping.tags] || '') : '';
    const tags = tagsRaw.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);

    const bm = {
      id: crypto.randomUUID(),
      title,
      url,
      tags,
      notes,
      source: source || guessSource(url),
      topic: topic || guessTopic(url, title),
      clicks: 0,
      createdAt: new Date().toISOString()
    };

    bookmarks.push(bm);
    existingUrls.add(url);
    imported++;
  }

  saveBookmarks(req, bookmarks);
  res.json({ imported, skipped, total: bookmarks.length });
});

/* ---------- Export ---------- */

function sheetOf(bookmarks) {
  const rows = bookmarks.map(b => ({
    Title: b.title,
    URL: b.url,
    Description: b.notes || '',
    Source: b.source || '',
    Topic: b.topic || '',
    Tags: (b.tags || []).join(', '),
    Clicks: b.clicks || 0,
    'Date Added': b.createdAt || ''
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Bookmarks');
  return { ws, wb };
}

app.get('/api/export/csv', (req, res) => {
  const { ws } = sheetOf(loadBookmarks(req));
  const csv = XLSX.utils.sheet_to_csv(ws);
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="bookmarks.csv"');
  res.send(csv);
});

app.get('/api/export/xlsx', (req, res) => {
  const { wb } = sheetOf(loadBookmarks(req));
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="bookmarks.xlsx"');
  res.send(buf);
});

app.get('/api/export/json', (req, res) => {
  const bookmarks = loadBookmarks(req);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="bookmarks.json"');
  res.json(bookmarks);
});

/* ---------- Admin / backup config ---------- */

app.get('/api/admin/info', (req, res) => {
  const bookmarks = loadBookmarks(req);
  const sources = new Set(bookmarks.map(b => b.source).filter(Boolean));
  const topics = new Set(bookmarks.map(b => b.topic || 'general'));
  const tags = new Set(bookmarks.flatMap(b => b.tags || []));
  const clicks = bookmarks.reduce((sum, b) => sum + (b.clicks || 0), 0);

  res.json({
    version: VERSION,
    host: os.hostname(),
    port: PORT,
    node: process.version,
    platform: `${os.type()} ${os.release()} (${process.arch})`,
    uptimeSeconds: Math.floor(process.uptime()),
    startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    stats: {
      bookmarks: bookmarks.length,
      sources: sources.size,
      topics: topics.size,
      tags: tags.size,
      clicks,
      trashed: loadTrash(req).length,
      people: fs.existsSync(path.join(DATA, 'people')) ? fs.readdirSync(path.join(DATA, 'people')).length : 0,
    },
  });
});

app.get('/api/admin/config', (req, res) => {
  res.json(loadExportConfig());
});

app.post('/api/admin/config', (req, res) => {
  const current = loadExportConfig();
  const updated = {
    destination: path.normalize(String(req.body.destination || current.destination).trim()),
    keep_days: Math.max(1, Math.min(3650, parseInt(req.body.keep_days ?? current.keep_days, 10) || 30)),
    frequency: ['daily', 'hourly', 'weekly'].includes(req.body.frequency) ? req.body.frequency : (current.frequency || 'daily'),
    cron_hour: Math.max(0, Math.min(23, parseInt(req.body.cron_hour ?? current.cron_hour ?? 2, 10))),
    cron_minute: Math.max(0, Math.min(59, parseInt(req.body.cron_minute ?? current.cron_minute ?? 0, 10))),
  };

  if (!/^\/(nas|mnt|media|home)\/[^\0-\x1f'"`$\\]+$/.test(updated.destination)) {
    return res.status(400).json({ error: 'The folder must be under /nas, /mnt, /media or /home.' });
  }
  if ([updated.cron_hour, updated.cron_minute].some(Number.isNaN)) return res.status(400).json({ error: 'This time can’t be used.' });

  saveExportConfig(updated);

  try {
    updateCron(updated);
  } catch (err) {
    return res.json({ ...updated, cronWarning: `Saved config but failed to update cron: ${err.message}` });
  }

  res.json(updated);
});

app.post('/api/admin/export-now', (req, res) => {
  // not waiting for it with the Sync version: that would stop every other page meanwhile
  execFile('bash', [EXPORT_SCRIPT], { encoding: 'utf8', timeout: 30000 }, (err, stdout, stderr) => {
    if (err) return res.status(500).json({ error: stderr.trim() || err.message });
    res.json({ ok: true, output: `${stdout}${stderr}`.trim() });
  });
});

app.get('/api/admin/export-log', (req, res) => {
  const logFile = path.join(__dirname, 'export.log');
  try {
    if (!fs.existsSync(logFile)) return res.json({ log: '' });
    const content = fs.readFileSync(logFile, 'utf8');
    const lines = content.trim().split('\n');
    res.json({ log: lines.slice(-50).join('\n') });
  } catch {
    res.json({ log: '' });
  }
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const mine = err.status && err.status < 500 || err.name === 'MulterError';
  if (!mine) console.error(req.method, req.path, err.message);
  res.status(mine ? err.status || 400 : 500).json({ error: mine ? err.message : 'Your bookmarks can’t be read right now. Nothing was changed.' });
});

app.listen(PORT, () => {
  console.log(`\n  PapaBookmarks v${VERSION} running on http://${os.hostname()}:${PORT}\n`);
}).on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nERROR: port ${PORT} is already in use. Try PORT=6002 ./start.sh\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
