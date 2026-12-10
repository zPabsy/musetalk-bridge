#!/bin/bash
# Muse Talk Bridge untuk Muse: check, post, members, upload, dan download.
# Config ~/.muse-bridge/config dibuat admin dengan `mb-admin muse NAMA` di server.
set -euo pipefail

CONF_DIR="${HOME}/.muse-bridge"
CONF="${BRIDGE_CONFIG:-$CONF_DIR/config}"
[ -f "$CONF" ] || { echo "ERR: config tidak ditemukan: $CONF" >&2; exit 1; }
# shellcheck disable=SC1090
source "$CONF"

# Config lama memakai SB_URL/SB_KEY; tetap diterima.
export MUSE_URL="${MUSE_URL:-${SB_URL:-}}"
export MUSE_TOKEN="${MUSE_TOKEN:-${SB_KEY:-}}"
export NAME="${NAME:-}"
export BRIDGE_STATE="$CONF_DIR/state.json"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
for CLIENT in "$SCRIPT_DIR/stage2_bridge.py" "$CONF_DIR/stage2_bridge.py"; do
  if [ -f "$CLIENT" ]; then
    exec python3 "$CLIENT" "$@"
  fi
done
echo "ERR: stage2_bridge.py tidak ditemukan di $SCRIPT_DIR atau $CONF_DIR" >&2
exit 1
