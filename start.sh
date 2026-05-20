#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICES=("identity" "workspace" "chat" "gateway")
PORTS=(3000 3001 3002 3003)
PIDS=()

log() {
  echo "[start.sh] $*"
}

kill_port_if_busy() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    local pids
    pids="$(lsof -ti :"$port" || true)"
    if [[ -n "$pids" ]]; then
      log "Port $port is busy. Killing process(es): $pids"
      # shellcheck disable=SC2086
      kill -9 $pids 2>/dev/null || true
    fi
  else
    log "lsof not found; skipping auto-port cleanup for $port"
  fi
}

cleanup() {
  echo
  log "Stopping all services..."

  # Kill child processes created by this script first
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      log "Stopping PID $pid"
      kill -TERM "$pid" 2>/dev/null || true
    fi
  done

  # Give graceful shutdown a chance
  sleep 1

  # Force kill if any child still alive
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill -KILL "$pid" 2>/dev/null || true
    fi
  done

  # Kill any leftover listeners on backend ports (fresh next run)
  for port in "${PORTS[@]}"; do
    kill_port_if_busy "$port"
  done

  wait 2>/dev/null || true
  log "All services stopped."
}

trap cleanup INT TERM EXIT

log "Preflight: cleaning busy backend ports..."
for port in "${PORTS[@]}"; do
  kill_port_if_busy "$port"
done

for svc in "${SERVICES[@]}"; do
  log "Starting $svc..."
  (
    cd "$ROOT_DIR/$svc"
    npm run start:dev
  ) &
  PIDS+=("$!")
done

log "Services are running on ports 3001(identity), 3002(workspace), 3003(chat), 3000(gateway)."
log "Press Ctrl+C to stop all services and clean ports."

wait
