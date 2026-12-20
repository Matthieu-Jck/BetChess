#!/usr/bin/env bash
# Pulls the latest BetChess from GitHub and restarts the service.
# Games in progress are lost when the server restarts: run it when nobody is playing.
set -euo pipefail

LABEL="com.betchess.server"
PORT="${BETCHESS_PORT:-3000}"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nError: %s\n' "$*" >&2; exit 1; }

cd "${REPO_DIR}"

say "Fetching the latest version"
git pull --ff-only

say "Installing dependencies"
npm ci --omit=dev --no-audit --no-fund

say "Restarting BetChess (asks for your password)"
sudo launchctl kickstart -k "system/${LABEL}" || fail "the service is not installed yet. Run ./deploy/macmini/install.sh first."

for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
    echo "Updated to $(git log -1 --format='%h %s') and running."
    exit 0
  fi
  sleep 1
done

fail "BetChess did not come back. Read the log with: tail -n 50 ${HOME}/Library/Logs/BetChess/server.log"
