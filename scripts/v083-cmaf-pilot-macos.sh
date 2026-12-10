#!/usr/bin/env bash
set -euo pipefail

PLUGIN_DIR="/Users/gecko/Library/Application Support/camera.ui/camera.ui/plugins/@chrisalvir1/camera-ui-homekit-4k"
STORAGE_DIR="/Users/gecko/Library/Application Support/camera.ui/camera.ui/volume/plugins/storage/@chrisalvir1/camera-ui-homekit-4k"
FEATURES_FILE="$STORAGE_DIR/config/features.json"
FEATURES_BACKUP="$HOME/jardin-cmaf-pilot/features.pre-v083.json"
BACKUP_DIR="$HOME/jardin-cmaf-pilot/backup-v0.8.1"
LOG_FILE="/Users/gecko/Library/Application Support/camera.ui/camera.ui/volume/camera.ui.log"

JARDIN_ID="c47abc56-42a1-47d5-9c99-fafa2bba5193"
SALA_ID="af880e8a-1ef3-4545-a0c8-9877d8bca4f3"

stop_camera_ui() {
  osascript -e 'tell application "camera.ui" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do
    if ! pgrep -f "camera\.ui\.app|@chrisalvir1/camera-ui-homekit-4k" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  pkill -TERM -f "camera\.ui\.app|@chrisalvir1/camera-ui-homekit-4k" >/dev/null 2>&1 || true
  for _ in $(seq 1 10); do
    if ! pgrep -f "camera\.ui\.app|@chrisalvir1/camera-ui-homekit-4k" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done
  pkill -KILL -f "camera\.ui\.app|@chrisalvir1/camera-ui-homekit-4k" >/dev/null 2>&1 || true
  sleep 1
}

start_camera_ui() {
  open -a "/Applications/camera.ui.app"
}

merge_features() {
  mkdir -p "$(dirname "$FEATURES_FILE")" "$(dirname "$FEATURES_BACKUP")"
  if [[ -f "$FEATURES_FILE" && ! -f "$FEATURES_BACKUP" ]]; then
    cp "$FEATURES_FILE" "$FEATURES_BACKUP"
  fi
  python3 - "$FEATURES_FILE" "$JARDIN_ID" "$SALA_ID" <<'PY'
import json, os, sys
path, jardin, sala = sys.argv[1], sys.argv[2], sys.argv[3]
data = {"schemaVersion": 1, "global": {}, "cameras": {}}
if os.path.exists(path):
    with open(path, "r", encoding="utf-8") as f:
        loaded = json.load(f)
        if isinstance(loaded, dict):
            data.update(loaded)
data.setdefault("schemaVersion", 1)
data.setdefault("global", {})
cams = data.setdefault("cameras", {})
for cid in (jardin, sala):
    cam = dict(cams.get(cid) or {})
    cam["recording.cmafExperimental"] = True
    cam["recording.cmafUnencrypted"] = False
    cams[cid] = cam
tmp = f"{path}.tmp"
with open(tmp, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
    f.write("\n")
os.replace(tmp, path)
PY
}

cmd="${1:-}"
case "$cmd" in
  install)
    bundle_zip="${2:-}"
    expected_sha="${3:-}"
    if [[ -z "$bundle_zip" || -z "$expected_sha" ]]; then
      echo "Usage: $0 install <bundle.zip> <expected-sha256>" >&2
      exit 1
    fi
    actual_sha="$(shasum -a 256 "$bundle_zip" | awk '{print $1}')"
    if [[ "$actual_sha" != "$expected_sha" ]]; then
      echo "SHA-256 mismatch: expected $expected_sha, got $actual_sha" >&2
      exit 1
    fi
    echo "bundle.zip SHA-256 verified: $actual_sha"

    if [[ ! -d "$BACKUP_DIR" ]]; then
      mkdir -p "$(dirname "$BACKUP_DIR")"
      cp -R "$PLUGIN_DIR" "$BACKUP_DIR"
      echo "Created v0.8.1 backup at $BACKUP_DIR"
    fi

    stage="$(mktemp -d)"
    trap 'rm -rf "$stage"' EXIT
    unzip -q "$bundle_zip" -d "$stage"

    stop_camera_ui
    rm -rf "$PLUGIN_DIR/dist" "$PLUGIN_DIR/.bundle-assets" "$PLUGIN_DIR/node_modules/@homebridge/hap-nodejs"
    cp -R "$stage/dist" "$PLUGIN_DIR/dist"
    if [[ -d "$stage/.bundle-assets" ]]; then
      cp -R "$stage/.bundle-assets" "$PLUGIN_DIR/.bundle-assets"
      mkdir -p "$PLUGIN_DIR/node_modules/@homebridge"
      cp -R "$stage/.bundle-assets/hap-nodejs" "$PLUGIN_DIR/node_modules/@homebridge/hap-nodejs"
    fi
    cp "$stage/package.json" "$PLUGIN_DIR/package.json"

    merge_features
    start_camera_ui
    echo "v0.8.3 CMAF pilot installed for JARDIN-VIMTAG ($JARDIN_ID) and SALA-VIMTAG ($SALA_ID)."
    echo "HAP pairings, accessories/config.json, and all other 13 cameras were NOT touched."
    echo "Watch live logs with:"
    echo "  tail -f \"$LOG_FILE\""
    ;;

  rollback)
    if [[ ! -d "$BACKUP_DIR" ]]; then
      echo "Backup directory not found: $BACKUP_DIR" >&2
      exit 1
    fi
    stop_camera_ui
    rm -rf "$PLUGIN_DIR"
    cp -R "$BACKUP_DIR" "$PLUGIN_DIR"
    if [[ -f "$FEATURES_BACKUP" ]]; then
      cp "$FEATURES_BACKUP" "$FEATURES_FILE"
    else
      rm -f "$FEATURES_FILE"
    fi
    start_camera_ui
    echo "Rolled back cleanly to v0.8.1; HAP pairings and storage untouched."
    ;;

  *)
    echo "Usage: $0 {install <bundle.zip> <sha256>|rollback}" >&2
    exit 1
    ;;
esac
