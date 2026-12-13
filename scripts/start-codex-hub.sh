#!/usr/bin/env bash
set -euo pipefail
export PATH="/home/hruaia/.nvm/versions/node/v20.20.2/bin:/home/hruaia/.nvm/versions/node/v22.20.0/bin:$PATH"
PORT="${FINNA_CODEX_HUB_PORT:-8787}"
mkdir -p "$HOME/.codex" "$HOME/.codex-2" "$HOME/.codex-3"
echo "Starting Finna 3-Account Codex Parallel Solver Hub on http://127.0.0.1:${PORT} ..."
exec python3 "$(dirname "$0")/codex-solver-hub.py"
