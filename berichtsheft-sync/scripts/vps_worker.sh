#!/usr/bin/env bash
# Worker Berichtsheft di VPS Linux (Ubuntu-like).
# API hanya di 127.0.0.1. HP masuk lewat Tailscale SSH, bukan dengan membuka port ke internet.
#
# Paket apt untuk Python + Chromium Playwright (Ubuntu 22.04 names).
# Ubuntu 24.04 sering memakai varian t64 (libasound2t64, libatk1.0-0t64, ...).
# Jika baris apt gagal, jalankan setelah venv ada:
#   sudo .venv/bin/python -m playwright install-deps chromium
#
# Exact apt line (juga dicetak script jika sudo tidak bisa non-interaktif):
#   sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip ca-certificates curl git libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libdbus-1-3 libxkbcommon0 libatspi2.0-0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 libx11-6 libx11-xcb1 libxcb1 libxext6 libxshmfence1 fonts-liberation fonts-unifont
#
# Usage:
#   ./scripts/vps_worker.sh          # setup + start
#   ./scripts/vps_worker.sh setup
#   ./scripts/vps_worker.sh start
#   ./scripts/vps_worker.sh stop
#   ./scripts/vps_worker.sh status
#   ./scripts/vps_worker.sh run      # foreground, dipakai unit systemd
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PORT=8765
BIND_HOST=127.0.0.1
APT_LINE="sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip ca-certificates curl git libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libdbus-1-3 libxkbcommon0 libatspi2.0-0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 libx11-6 libx11-xcb1 libxcb1 libxext6 libxshmfence1 fonts-liberation fonts-unifont"
PY=""
ENV_CREATED=0
APT_TRIED_OK=0

usage() {
  echo "Usage: $0 [up|setup|start|stop|status|run]"
}

has_root() {
  [[ "$(id -u)" -eq 0 ]] && return 0
  sudo -n true 2>/dev/null
}

as_root() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

service_owner() {
  SERVICE_USER="$(stat -c '%U' "$ROOT" 2>/dev/null || id -un)"
  SERVICE_GROUP="$(stat -c '%G' "$ROOT" 2>/dev/null || id -gn)"
}

resolve_python() {
  if [[ -x "$ROOT/.venv/bin/python" ]]; then
    PY="$ROOT/.venv/bin/python"
  else
    PY="$(command -v python3)"
  fi
}

choose_python() {
  if [[ -x "$ROOT/.venv/bin/python" ]]; then
    PY="$ROOT/.venv/bin/python"
    return
  fi
  if python3 -m venv "$ROOT/.venv"; then
    PY="$ROOT/.venv/bin/python"
    return
  fi
  echo "python3-venv tidak ada. Memakai python3 sistem."
  echo "Pasang venv dengan: sudo apt-get install -y python3-venv"
  rm -rf "$ROOT/.venv"
  PY="$(command -v python3)"
}

install_os_packages() {
  echo "Paket apt Chromium/Python (lewati jika sudah terpasang):"
  echo "  ${APT_LINE}"
  if has_root; then
    echo "→ sudo non-interaktif ada, mencoba apt…"
    if as_root apt-get update && as_root apt-get install -y \
      python3 python3-venv python3-pip ca-certificates curl git \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libdbus-1-3 libxkbcommon0 libatspi2.0-0 libxcomposite1 libxdamage1 \
      libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 \
      libx11-6 libx11-xcb1 libxcb1 libxext6 libxshmfence1 \
      fonts-liberation fonts-unifont; then
      APT_TRIED_OK=1
    else
      echo "⚠ apt gagal (Ubuntu 24.04 sering butuh nama paket t64)."
      echo "  Setelah pip, script mencoba: sudo ${ROOT}/.venv/bin/python -m playwright install-deps chromium"
      echo "  Atau tempel baris ini:"
      echo "  ${APT_LINE}"
    fi
  else
    echo "⚠ sudo non-interaktif tidak ada. Apt dilewati. Tempel baris ini di VPS, lalu jalankan script lagi:"
    echo "  ${APT_LINE}"
  fi
}

ensure_files() {
  mkdir -p "$ROOT/logs" "$ROOT/data" "$ROOT/output"
  if [[ ! -f "$ROOT/.env" ]]; then
    cp "$ROOT/.env.example" "$ROOT/.env"
    chmod 600 "$ROOT/.env" || true
    ENV_CREATED=1
    echo "→ .env dibuat dari .env.example"
    echo "  Isi TELEGRAM_BOT_TOKEN, BLOK_USERNAME, BLOK_PASSWORD, GEMINI_API_KEY, DASHBOARD_TOKEN."
    echo "  Jangan commit .env."
  else
    chmod 600 "$ROOT/.env" || true
  fi
  if [[ ! -f "$ROOT/config.yaml" ]]; then
    cp "$ROOT/config.example.yaml" "$ROOT/config.yaml"
    # Contoh repo memakai 0.0.0.0 untuk tunnel cloud. Di VPS tetap loopback.
    sed -i 's/^  host:.*$/  host: "127.0.0.1"/' "$ROOT/config.yaml"
    echo "→ config.yaml dari contoh, host dipaksa 127.0.0.1"
  fi
}

check_env() {
  "$PY" - <<'PY'
import os
import sys

from berichtsheft.config_loader import load_dotenv

load_dotenv()
missing = []
token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
if len(token) < 20:
    missing.append("TELEGRAM_BOT_TOKEN")
if missing:
    print("✗ .env belum diisi: " + ", ".join(missing))
    print("  Jangan commit .env. Lalu: ./scripts/vps_worker.sh start")
    sys.exit(1)
warn = [
    key
    for key in ("BLOK_USERNAME", "BLOK_PASSWORD", "GEMINI_API_KEY", "DASHBOARD_TOKEN")
    if not os.environ.get(key, "").strip()
]
if warn:
    print("⚠ masih kosong: " + ", ".join(warn))
    print("  Login BLok butuh BLOK_USERNAME + BLOK_PASSWORD. Gemini butuh GEMINI_API_KEY.")
    print("  Isi DASHBOARD_TOKEN sebelum tailscale serve (token kosong = API terbuka).")
PY
}

cmd_setup() {
  ensure_files
  install_os_packages
  choose_python
  echo "→ pip install ($PY)"
  "$PY" -m pip install --upgrade pip
  "$PY" -m pip install -r "$ROOT/requirements.txt"
  if [[ "$APT_TRIED_OK" -eq 0 ]] && has_root; then
    echo "→ playwright install-deps chromium"
    as_root "$PY" -m playwright install-deps chromium || echo "⚠ install-deps gagal. Baris apt ada di atas."
  fi
  echo "→ playwright install chromium"
  if ! "$PY" -m playwright install chromium; then
    echo "⚠ playwright install chromium gagal. Bot Telegram tetap bisa jalan; login BLok belum."
    echo "  ${APT_LINE}"
  fi
  if [[ ! -f "$ROOT/berichtsheft.db" ]]; then
    echo "→ init database"
    "$PY" -m berichtsheft init
  fi
  if [[ "$ENV_CREATED" -eq 1 ]]; then
    echo "Isi .env dulu, jangan commit, lalu: ./scripts/vps_worker.sh start"
    return 1
  fi
}

pid_alive() {
  local f="$1"
  [[ -f "$f" ]] || return 1
  local pid
  pid="$(cat "$f" 2>/dev/null || true)"
  [[ -n "$pid" ]] || return 1
  kill -0 "$pid" 2>/dev/null
}

systemd_ready() {
  [[ -d /run/systemd/system ]] || return 1
  command -v systemctl >/dev/null 2>&1 || return 1
  has_root
}

install_unit() {
  service_owner
  local rendered
  rendered="$(mktemp)"
  sed \
    -e "s|__ROOT__|${ROOT}|g" \
    -e "s|__USER__|${SERVICE_USER}|g" \
    -e "s|__GROUP__|${SERVICE_GROUP}|g" \
    "$ROOT/scripts/berichtsheft-worker.service" >"$rendered"
  mkdir -p "$ROOT/logs"
  cp "$rendered" "$ROOT/logs/berichtsheft-worker.service"
  if systemd_ready; then
    as_root cp "$rendered" /etc/systemd/system/berichtsheft-worker.service
    as_root systemctl daemon-reload
    echo "→ systemd unit terpasang (user=${SERVICE_USER})"
  else
    echo "→ unit ter-render di logs/berichtsheft-worker.service (butuh sudo untuk memasang)"
  fi
  rm -f "$rendered"
}

start_nohup() {
  mkdir -p "$ROOT/logs"
  if pid_alive "$ROOT/logs/api.pid"; then
    echo "→ API sudah jalan (pid $(cat "$ROOT/logs/api.pid"))"
  else
    echo "→ nohup serve --host ${BIND_HOST} --port ${PORT}"
    # shellcheck disable=SC2094
    nohup "$PY" -m berichtsheft serve --host "$BIND_HOST" --port "$PORT" >>"$ROOT/logs/api.log" 2>&1 &
    echo $! >"$ROOT/logs/api.pid"
  fi
  if pid_alive "$ROOT/logs/bot.pid"; then
    echo "→ bot Telegram sudah jalan (pid $(cat "$ROOT/logs/bot.pid"))"
  else
    echo "→ nohup bot"
    nohup "$PY" -m berichtsheft bot >>"$ROOT/logs/bot.log" 2>&1 &
    echo $! >"$ROOT/logs/bot.pid"
  fi
}

stop_nohup() {
  local f pid
  for f in "$ROOT/logs/api.pid" "$ROOT/logs/bot.pid"; do
    if [[ -f "$f" ]]; then
      pid="$(cat "$f" 2>/dev/null || true)"
      if [[ -n "${pid}" ]] && kill -0 "$pid" 2>/dev/null; then
        echo "→ stop pid ${pid}"
        kill "$pid" 2>/dev/null || true
      fi
      rm -f "$f"
    fi
  done
}

cmd_start() {
  resolve_python
  check_env
  install_unit
  if systemd_ready; then
    stop_nohup
    as_root systemctl enable --now berichtsheft-worker.service
    echo "→ systemd: berichtsheft-worker.service"
  else
    echo "→ tanpa systemd (tidak ada sudo non-interaktif atau bukan mesin systemd). Pakai nohup."
    start_nohup
  fi
  sleep 2
  cmd_status || true
}

cmd_stop() {
  if systemd_ready && [[ -f /etc/systemd/system/berichtsheft-worker.service ]]; then
    as_root systemctl disable --now berichtsheft-worker.service || true
  fi
  stop_nohup
}

cmd_status() {
  resolve_python
  if [[ -f /etc/systemd/system/berichtsheft-worker.service ]] && command -v systemctl >/dev/null 2>&1; then
    systemctl is-active berichtsheft-worker.service || true
    systemctl --no-pager --full status berichtsheft-worker.service || true
  fi
  if pid_alive "$ROOT/logs/api.pid"; then
    echo "nohup API pid $(cat "$ROOT/logs/api.pid")"
  fi
  if pid_alive "$ROOT/logs/bot.pid"; then
    echo "nohup bot pid $(cat "$ROOT/logs/bot.pid")"
  fi
  echo "→ curl http://${BIND_HOST}:${PORT}/health"
  if curl -fsS "http://${BIND_HOST}:${PORT}/health"; then
    echo
  else
    echo "✗ health gagal. Lihat $ROOT/logs/api.log"
    return 1
  fi
  "$PY" -m berichtsheft telegram-check || return 1
}

cmd_run() {
  # Dipanggil unit systemd. Jangan memanggil systemctl dari sini.
  resolve_python
  export PYTHONUNBUFFERED=1
  "$PY" -m berichtsheft serve --host "$BIND_HOST" --port "$PORT" &
  local serve_pid=$!
  "$PY" -m berichtsheft bot &
  local bot_pid=$!
  cleanup() {
    kill "$serve_pid" "$bot_pid" 2>/dev/null || true
    wait "$serve_pid" "$bot_pid" 2>/dev/null || true
  }
  on_term() {
    cleanup
    exit 0
  }
  trap on_term TERM INT
  while true; do
    if ! kill -0 "$serve_pid" 2>/dev/null; then
      echo "serve berhenti" >&2
      cleanup
      exit 1
    fi
    if ! kill -0 "$bot_pid" 2>/dev/null; then
      echo "bot berhenti" >&2
      cleanup
      exit 1
    fi
    sleep 2
  done
}

main() {
  local cmd="${1:-up}"
  case "$cmd" in
    up) cmd_setup && cmd_start ;;
    setup) cmd_setup ;;
    start) cmd_start ;;
    stop) cmd_stop ;;
    status) cmd_status ;;
    run) cmd_run ;;
    -h|--help|help) usage ;;
    *)
      usage
      exit 1
      ;;
  esac
}

main "${1:-up}"
