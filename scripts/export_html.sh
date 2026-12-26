#!/usr/bin/env bash
# Nightly HTML export of PapaBookmarks to a configurable destination.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
CONFIG_FILE="$PROJECT_DIR/export_config.json"

BOOKMARKS_FILE="$PROJECT_DIR/bookmarks.json"   # read directly: works with the app or the login service down
EXPORT_DIR="/nas/Backup/Bookmarks"
KEEP_DAYS=30

if [ -f "$CONFIG_FILE" ]; then
  EXPORT_DIR=$(python3 -c "import json; print(json.load(open('$CONFIG_FILE')).get('destination','$EXPORT_DIR'))")
  KEEP_DAYS=$(python3 -c "import json; print(json.load(open('$CONFIG_FILE')).get('keep_days',$KEEP_DAYS))")
fi

mkdir -p "$EXPORT_DIR"

[ -r "$BOOKMARKS_FILE" ] || { echo "ERROR: cannot read $BOOKMARKS_FILE" >&2; exit 1; }

EXPORT_DATE=$(date '+%Y-%m-%d %H:%M')

python3 - "$BOOKMARKS_FILE" "$EXPORT_DATE" <<'PYEOF' > "$EXPORT_DIR/bookmarks.html.tmp"
import json, sys, html

bookmarks = json.load(open(sys.argv[1], encoding='utf-8'))
export_date = sys.argv[2]

bookmarks.sort(key=lambda b: b.get('clicks', 0), reverse=True)

rows = []
for b in bookmarks:
    notes = html.escape(b.get('notes', ''))
    title = html.escape(b.get('title', ''))
    url = html.escape(b.get('url', ''))
    source = html.escape(b.get('source', ''))
    topic = html.escape(b.get('topic', 'general'))
    clicks = b.get('clicks', 0)
    created = b.get('createdAt', '')[:10]
    rows.append(f'''    <tr>
      <td><a href="{url}" target="_blank">{title}</a></td>
      <td class="notes">{notes}</td>
      <td class="date">{created}</td>
      <td>{source}</td>
      <td class="num">{clicks}</td>
      <td class="topic">{topic}</td>
    </tr>''')

table_rows = '\n'.join(rows)

print(f'''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PapaBookmarks Export — {export_date}</title>
  <style>
    :root {{
      --bg: #0e1116; --text: #e6edf3; --muted: #9ba6b3;
      --border: #2a313c; --accent: #4051b5; --card: #161b22;
    }}
    @media (prefers-color-scheme: light) {{
      :root {{
        --bg: #f5f7fb; --text: #1d2330; --muted: #5b6473;
        --border: #d8dee9; --accent: #4051b5; --card: #ffffff;
      }}
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0; padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg); color: var(--text);
    }}
    h1 {{ font-size: 22px; margin: 0 0 4px; }}
    .meta {{ color: var(--muted); font-size: 13px; margin-bottom: 20px; }}
    table {{
      width: 100%; border-collapse: collapse;
      background: var(--card); border-radius: 12px;
      overflow: hidden;
    }}
    th, td {{
      text-align: left; padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      font-size: 14px;
    }}
    th {{ font-size: 12px; text-transform: uppercase; color: var(--muted); letter-spacing: 0.5px; }}
    tr:last-child td {{ border-bottom: none; }}
    a {{ color: var(--accent); text-decoration: none; }}
    a:hover {{ text-decoration: underline; }}
    .url {{ color: var(--muted); font-size: 12px; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }}
    .tags {{ color: var(--muted); font-size: 12px; }}
    .notes {{ color: var(--muted); font-size: 13px; max-width: 200px; }}
    .num {{ text-align: center; }}
    .date {{ white-space: nowrap; color: var(--muted); }}
  </style>
</head>
<body>
  <h1>PapaBookmarks</h1>
  <p class="meta">Exported {export_date} &mdash; {len(bookmarks)} bookmark{"s" if len(bookmarks) != 1 else ""}</p>
  <table>
    <thead>
      <tr>
        <th>Name</th><th>Description</th><th>Date Added</th><th>Source</th><th>Clicks</th><th>Topic</th>
      </tr>
    </thead>
    <tbody>
{table_rows}
    </tbody>
  </table>
</body>
</html>''')
PYEOF

mv "$EXPORT_DIR/bookmarks.html.tmp" "$EXPORT_DIR/bookmarks.html"

# Dated snapshot
cp "$EXPORT_DIR/bookmarks.html" "$EXPORT_DIR/bookmarks_$(date '+%Y-%m-%d').html"

# Prune old snapshots
find "$EXPORT_DIR" -name 'bookmarks_*.html' -mtime "+$KEEP_DAYS" -delete 2>/dev/null || true

COUNT=$(python3 -c 'import sys,json; print(len(json.load(open(sys.argv[1]))))' "$BOOKMARKS_FILE")
echo "$(date '+%Y-%m-%d %H:%M:%S') — Exported $COUNT bookmarks to $EXPORT_DIR"
