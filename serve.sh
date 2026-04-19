#!/usr/bin/env bash
# Run a local static server so ES modules load. Any port works.
cd "$(dirname "$0")"
PORT="${1:-8080}"
echo "Spacedogs → http://localhost:$PORT"
python3 -m http.server "$PORT"
