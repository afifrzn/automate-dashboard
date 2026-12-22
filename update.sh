#!/bin/bash
set -euo pipefail
APP_DIR="/home/student/automate-dashboard"
export HOME="${HOME:-/home/student}"
if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi
export PATH="$HOME/.cargo/bin:/usr/local/bin:/usr/bin:/bin"

echo "[1/4] Building React frontend..."
cd "$APP_DIR/frontend-react"
NODE_OPTIONS='--max-old-space-size=384' npm run build

echo "[2/4] Running Rust tests..."
cd "$APP_DIR/backend-rust"
CARGO_BUILD_JOBS=1 cargo test

echo "[3/4] Building Rust release binary..."
CARGO_BUILD_JOBS=1 cargo build --release

echo "[4/4] Restarting systemd service..."
sudo -n /usr/bin/systemctl restart automate-dashboard
sudo -n /usr/bin/systemctl is-active --quiet automate-dashboard

for _ in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:8080/api/v1/overview >/dev/null 2>&1; then
    echo "DEPLOY_OK"
    exit 0
  fi
  sleep 1
done

echo "ERROR: Service restarted but health check failed"
exit 1
