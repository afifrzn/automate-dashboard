#!/bin/bash
set -e
APP_DIR="/home/student/automate-dashboard"
cd "$APP_DIR"

echo "[1/4] Building React frontend..."
cd "$APP_DIR/frontend-react"
NODE_OPTIONS='--max-old-space-size=384' npm run build

echo "[2/4] Running Rust tests..."
source "$HOME/.cargo/env"
cd "$APP_DIR/backend-rust"
CARGO_BUILD_JOBS=1 cargo test

echo "[3/4] Building Rust release binary..."
CARGO_BUILD_JOBS=1 cargo build --release

echo "[4/4] Restarting systemd service..."
sudo systemctl restart automate-dashboard
sudo systemctl is-active --quiet automate-dashboard && echo "DEPLOY_OK"
