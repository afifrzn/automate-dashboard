#!/bin/bash
set -euo pipefail

APP_DIR="${APP_DIR:-/home/student/automate-dashboard}"
BRANCH="${DEPLOY_BRANCH:-main}"
LOCK_FILE="${DEPLOY_LOCK_FILE:-/tmp/automate-dashboard-deploy.lock}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8080/api/v1/overview}"
FORCE=0

if [ "${1:-}" = "--force" ]; then
  FORCE=1
fi

export HOME="${HOME:-/home/student}"
if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi
export PATH="$HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin"
export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=10"

exec 200>"$LOCK_FILE"
if ! flock -n 200; then
  exit 0
fi

cd "$APP_DIR"

git fetch origin "$BRANCH" >/dev/null 2>&1
LOCAL_SHA="$(git rev-parse HEAD)"
REMOTE_SHA="$(git rev-parse "origin/$BRANCH")"

if [ "$LOCAL_SHA" = "$REMOTE_SHA" ] && [ "$FORCE" -ne 1 ]; then
  exit 0
fi

TS="$(date -Iseconds)"
echo "[$TS] Starting auto-deploy: $LOCAL_SHA -> $REMOTE_SHA (force=$FORCE)"

if [ "$LOCAL_SHA" != "$REMOTE_SHA" ]; then
  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "[$TS] ERROR: Local modifications present on server; aborting ff-only pull."
    exit 1
  fi
  git pull --ff-only origin "$BRANCH"
fi

NEW_SHA="$(git rev-parse HEAD)"
CHANGED_FILES=""
if [ "$LOCAL_SHA" != "$NEW_SHA" ]; then
  CHANGED_FILES="$(git diff --name-only "$LOCAL_SHA" "$NEW_SHA")"
fi

BUILD_REACT=0
BUILD_RUST=0
INSTALL_NPM=0

if [ "$FORCE" -eq 1 ]; then
  BUILD_REACT=1
  BUILD_RUST=1
fi
if grep -q "^frontend-react/" <<<"$CHANGED_FILES"; then
  BUILD_REACT=1
fi
if grep -qE "^frontend-react/package(-lock)?\.json$" <<<"$CHANGED_FILES"; then
  INSTALL_NPM=1
fi
if grep -q "^backend-rust/" <<<"$CHANGED_FILES"; then
  BUILD_RUST=1
fi

if [ "$BUILD_REACT" -eq 1 ]; then
  echo "[$TS] [1/4] Building React frontend..."
  cd "$APP_DIR/frontend-react"
  if [ "$INSTALL_NPM" -eq 1 ] || [ ! -d node_modules ]; then
    NODE_OPTIONS='--max-old-space-size=384' npm ci --no-audit --no-fund
  fi
  NODE_OPTIONS='--max-old-space-size=384' npm run build
fi

if [ "$BUILD_RUST" -eq 1 ]; then
  echo "[$TS] [2/4] Running Rust tests..."
  cd "$APP_DIR/backend-rust"
  CARGO_BUILD_JOBS=1 cargo test
  echo "[$TS] [3/4] Building Rust release binary..."
  CARGO_BUILD_JOBS=1 cargo build --release
fi

echo "[$TS] [4/4] Restarting automate-dashboard systemd service..."
sudo -n /usr/bin/systemctl restart automate-dashboard
sudo -n /usr/bin/systemctl is-active --quiet automate-dashboard

for _ in $(seq 1 15); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    echo "[$(date -Iseconds)] DEPLOY_OK commit=${NEW_SHA:0:7}"
    exit 0
  fi
  sleep 1
done

echo "[$(date -Iseconds)] ERROR: Service restarted but health check failed at $HEALTH_URL"
exit 1
