# PapaBookmarks 🔖

**v1.0.0** — a personal bookmark manager for the `papa*` family of self-hosted apps.

A single-page bookmark grid with live search, tag filtering, and a dark/light theme.
Bookmarks are stored in a flat `bookmarks.json` file — no database, no accounts.

## Quick start

```bash
git clone https://github.com/josephdahan-lab/papabookmarks.git
cd papabookmarks
./start.sh
```

Then open <http://localhost:6001>.

`start.sh` installs dependencies on first run. Requires Node 18+.

## Port

PapaBookmarks serves on **6001**, not 6000.

Port 6000 is on the blocked-port list in Chrome, Firefox, and Safari — it's the X11
port, and browsers refuse to load it with `ERR_UNSAFE_PORT`. Since this is a web UI,
6000 would make it unreachable. Override the port at runtime if 6001 is taken:

```bash
PORT=6002 ./start.sh
```

## Features

- **Card grid** of bookmarks, each linking out in a new tab
- **Live search** across titles, URLs, and notes
- **Tag filtering** — click chips to narrow; multiple tags AND together
- **Add / edit / delete** via a modal, with `Esc` and click-outside to dismiss
- **Dark / light theme**, remembered in `localStorage`
- **Forgiving URLs** — type `example.com` and it's normalized to `http://example.com/`
- **Tidy tags** — trimmed, lowercased, and deduplicated on save

## API

The front end is a client of a small JSON API, which you can also drive directly.

| Method   | Route                | Body                            | Returns              |
| -------- | -------------------- | ------------------------------- | -------------------- |
| `GET`    | `/api/bookmarks`     | —                               | array of bookmarks   |
| `POST`   | `/api/bookmarks`     | `{title, url, tags[], notes}`   | `201` + new bookmark |
| `PUT`    | `/api/bookmarks/:id` | `{title, url, tags[], notes}`   | updated bookmark     |
| `DELETE` | `/api/bookmarks/:id` | —                               | `{ok: true}`         |

`title` and a parseable `url` are required; a bad one returns `400` with a reason.
Unknown ids return `404`. `id` and `createdAt` are server-assigned and preserved
across edits.

Example:

```bash
curl -X POST http://localhost:6001/api/bookmarks \
  -H 'Content-Type: application/json' \
  -d '{"title":"Hacker News","url":"news.ycombinator.com","tags":["news"],"notes":"daily"}'
```

## Storage

Bookmarks live in `bookmarks.json` beside `server.js`, written atomically (temp file
+ rename) so an interrupted save can't truncate the file. It's gitignored: the server
seeds a starter set on first launch.

## Security

There is no authentication, and the server binds all interfaces. That's fine on a
trusted home network — the same posture as the other `papa*` apps — but don't expose
it to the public internet as-is.

## Layout

```
server.js        Express API + static file serving
start.sh         Dependency install + launcher
public/
  index.html     Markup and modal
  style.css      Theme variables, grid, cards
  app.js         Fetch client, rendering, filtering
bookmarks.json   Runtime data (gitignored)
```
