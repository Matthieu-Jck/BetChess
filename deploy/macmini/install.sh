#!/usr/bin/env bash
# Installs BetChess as a background service on this Mac: it starts at boot
# (no login needed) and restarts by itself if it crashes.
#
#   ./deploy/macmini/install.sh               install, or reinstall after changes
#   ./deploy/macmini/install.sh --print-plist show the service file without installing
#   ./deploy/macmini/install.sh --uninstall   stop and remove the service
#
# Optional settings, given in front of the command:
#   BETCHESS_PORT=3000  CLOCK_MINUTES=20  CLOCK_INCREMENT_SECONDS=0  RECONNECT_GRACE_SECONDS=60
set -euo pipefail

LABEL="com.betchess.server"
PLIST="/Library/LaunchDaemons/${LABEL}.plist"
PORT="${BETCHESS_PORT:-3000}"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG_DIR="${HOME}/Library/Logs/BetChess"
RUN_USER="$(id -un)"
MODE="${1:-install}"

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nError: %s\n' "$*" >&2; exit 1; }

plist() {
  local extra=""
  for name in CLOCK_MINUTES CLOCK_INCREMENT_SECONDS RECONNECT_GRACE_SECONDS; do
    if [[ -n "${!name:-}" ]]; then
      extra+="    <key>${name}</key><string>${!name}</string>"$'\n'
    fi
  done

  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>UserName</key><string>${RUN_USER}</string>
  <key>WorkingDirectory</key><string>${REPO_DIR}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>src/app.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key><string>production</string>
    <key>HOST</key><string>127.0.0.1</string>
    <key>PORT</key><string>${PORT}</string>
${extra}  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${LOG_DIR}/server.log</string>
  <key>StandardErrorPath</key><string>${LOG_DIR}/server.log</string>
</dict>
</plist>
EOF
}

if [[ "${MODE}" == "--uninstall" ]]; then
  say "Stopping and removing the BetChess service (asks for your password)"
  sudo launchctl bootout "system/${LABEL}" 2>/dev/null || true
  sudo rm -f "${PLIST}"
  echo "Removed. The logs are still in ${LOG_DIR}."
  exit 0
fi

NODE_BIN="$(command -v node || true)"
[[ -n "${NODE_BIN}" ]] || fail "Node.js is not installed. Install it with: brew install node"

if [[ "${MODE}" == "--print-plist" ]]; then
  plist
  exit 0
fi

[[ "${MODE}" == "install" ]] || fail "unknown option ${MODE}"
[[ "$(uname -s)" == "Darwin" ]] || fail "this script is for macOS."
[[ "${EUID}" -ne 0 ]] || fail "run it as your normal user, without sudo. It asks for your password when it needs it."

case "${REPO_DIR}" in
  "${HOME}/Desktop"* | "${HOME}/Documents"* | "${HOME}/Downloads"*)
    fail "macOS stops background services from reading Desktop, Documents and Downloads. Move the BetChess folder (for example to ${HOME}/BetChess) and run this again." ;;
esac

NODE_MAJOR="$("${NODE_BIN}" -p 'process.versions.node.split(".")[0]')"
((NODE_MAJOR >= 20)) || fail "BetChess needs Node.js 20 or newer (found $("${NODE_BIN}" -v)). Update it with: brew upgrade node"

say "Installing dependencies"
cd "${REPO_DIR}"
npm ci --omit=dev --no-audit --no-fund

say "Installing the service (asks for your password)"
mkdir -p "${LOG_DIR}"
TMP_PLIST="$(mktemp)"
plist > "${TMP_PLIST}"
plutil -lint "${TMP_PLIST}" >/dev/null
sudo launchctl bootout "system/${LABEL}" 2>/dev/null && sleep 2 || true
sudo install -m 644 -o root -g wheel "${TMP_PLIST}" "${PLIST}"
rm -f "${TMP_PLIST}"
sudo launchctl bootstrap system "${PLIST}"

say "Checking that BetChess answers"
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
    echo "BetChess is running at http://127.0.0.1:${PORT} (only this Mac can reach it so far)."
    echo "Next: put it on the internet. See step 4 of deploy/macmini/README.md."
    exit 0
  fi
  sleep 1
done

fail "the service did not answer. Read the log with: tail -n 50 ${LOG_DIR}/server.log"
