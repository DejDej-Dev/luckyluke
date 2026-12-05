#!/bin/bash
# Lucky Luke Station – Doppelklick zum Starten (macOS)
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then echo "Node.js fehlt: https://nodejs.org (LTS) installieren."; read -n1; exit 1; fi
[ -d node_modules/playwright-core ] || npm install --no-audit --no-fund
git pull --ff-only 2>/dev/null
( sleep 2; open "http://127.0.0.1:4777" ) &
node station/server.js
