#!/usr/bin/env bash
set -e

if ! command -v node &>/dev/null; then
  echo "ERROR: Node.js not found. Install Node 18+ from https://nodejs.org"
  exit 1
fi

cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  echo "Installing dependencies…"
  npm install
fi

echo ""
echo "  ╔═══════════════════════════╗"
echo "  ║     PapaBookmarks 🔖       ║"
echo "  ╚═══════════════════════════╝"
echo ""

# Serves on 6001 by default. Port 6000 is browser-blocked (X11), so it is not
# an option here. Override at runtime:  PORT=6002 ./start.sh

exec node server.js
