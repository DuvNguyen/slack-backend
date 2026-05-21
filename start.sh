#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICES=("identity" "workspace" "chat" "gateway")
PORTS=(3000 3001 3002 3003)
DB_PORTS=(5433 5434 5435 6379 9092)
PIDS=()
NGROK_PID=""
ENABLE_NGROK="${ENABLE_NGROK:-0}"
NGROK_PORT="${NGROK_PORT:-3000}"
NGROK_DOMAIN="${NGROK_DOMAIN:-}"

log() {
  echo "[start.sh] $*"
}

wait_for_port() {
  local host="$1"
  local port="$2"
  local timeout_sec="${3:-30}"
  local start_ts
  start_ts="$(date +%s)"

  while true; do
    if (echo >"/dev/tcp/${host}/${port}") >/dev/null 2>&1; then
      return 0
    fi

    if (( "$(date +%s)" - start_ts >= timeout_sec )); then
      return 1
    fi
    sleep 1
  done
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

  if [[ -n "${NGROK_PID:-}" ]] && kill -0 "$NGROK_PID" 2>/dev/null; then
    log "Stopping ngrok PID $NGROK_PID"
    kill -TERM "$NGROK_PID" 2>/dev/null || true
  fi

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

if command -v docker >/dev/null 2>&1; then
  log "Starting infrastructure containers (Postgres + Redis)..."
  docker compose -f "$ROOT_DIR/../docker-compose.yml" up -d postgres-identity postgres-workspace postgres-chat redis kafka >/dev/null
  for port in "${DB_PORTS[@]}"; do
    log "Waiting for localhost:$port ..."
    if ! wait_for_port "127.0.0.1" "$port" 45; then
      log "Port $port did not become ready in time."
      exit 1
    fi
  done
  log "Infrastructure is ready."
else
  log "docker not found. Ensure Postgres (5433/5434/5435) and Redis (6379) are running."
fi

for svc in "${SERVICES[@]}"; do
  log "Starting $svc..."
  (
    cd "$ROOT_DIR/$svc"
    npm run start:dev
  ) &
  PIDS+=("$!")
done

if [[ "$ENABLE_NGROK" == "1" ]]; then
  if ! command -v ngrok >/dev/null 2>&1; then
    log "ngrok not found. Install ngrok first, then run: ENABLE_NGROK=1 ./start.sh"
  else
    log "Starting ngrok tunnel for http://localhost:${NGROK_PORT} ..."
    if [[ -n "$NGROK_DOMAIN" ]]; then
      ngrok http --domain="$NGROK_DOMAIN" "$NGROK_PORT" &
    else
      ngrok http "$NGROK_PORT" &
    fi
    NGROK_PID="$!"
    log "ngrok started (PID $NGROK_PID)."
    log "Check forwarding URL at http://127.0.0.1:4040"
  fi
fi

log "Services are running on ports 3001(identity), 3002(workspace), 3003(chat), 3000(gateway)."
log "Press Ctrl+C to stop all services and clean ports."

wait
