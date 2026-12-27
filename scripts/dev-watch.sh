#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[jobscout] Starting full Docker Compose stack with live develop.watch..."

# Background watcher: re-applies `docker compose up -d --remove-orphans` if docker-compose.yml or .env changes.
watch_compose_files() {
  local last_hash=""
  while true; do
    local cur_hash
    cur_hash=$(shasum docker-compose.yml .env 2>/dev/null | shasum | awk '{print $1}')
    if [[ -n "$last_hash" && "$cur_hash" != "$last_hash" ]]; then
      echo "[jobscout] Detected docker-compose.yml or .env change — re-applying services..."
      docker compose up -d --remove-orphans || true
    fi
    last_hash="$cur_hash"
    sleep 3
  done
}

watch_compose_files &
WATCHER_PID=$!
trap 'kill "$WATCHER_PID" 2>/dev/null || true' EXIT INT TERM

exec docker compose up --build --remove-orphans --watch
