#!/usr/bin/env bash
# Run on the Linux Camera.UI host as root. Only the installed plugin code and a
# dedicated systemd drop-in are replaced. Pairings and Camera.UI storage are never copied.
set -euo pipefail
action=${1:?expected install, clear, encrypt or rollback}
state=/var/backups/homekit4k-jardin-cmaf
camera=c47abc56-42a1-47d5-9c99-fafa2bba5193
hap=dist/node_modules/@homebridge/hap-nodejs/dist/lib
files=(dist/index.js "$hap/camera/CMAFIngest.js" "$hap/controller/SecureVideoController.js")
[[ $EUID == 0 ]]
exec 9>/run/lock/homekit4k-jardin-cmaf.lock
flock -n 9

if [[ $action == install ]]; then
  archive=$(realpath "${2:?bundle.zip required}")
  [[ -f $archive && ! -e $state ]]
  python3 -m zipfile -t "$archive"
  mapfile -t units < <(systemctl list-units --type=service --state=running --plain --no-legend |
    awk 'tolower($1) ~ /^camera[.-]?ui(@[^ ]+)?\.service$/ {print $1}')
  if [[ -n ${CAMERA_UI_UNIT:-} ]]; then units=("$CAMERA_UI_UNIT"); fi
  [[ ${#units[@]} == 1 ]] || { echo 'Set CAMERA_UI_UNIT to the active Camera.UI unit.' >&2; exit 1; }
  unit=${units[0]}
  systemctl is-active --quiet "$unit"
  if [[ -n ${CAMERA_UI_PLUGIN_DIR:-} ]]; then
    targets=("$CAMERA_UI_PLUGIN_DIR")
  else
    mapfile -t targets < <(find /opt /var/lib /home /usr/local/lib -type f -path '*/@chrisalvir1/camera-ui-homekit-4k/package.json' -printf '%h\n' 2>/dev/null)
  fi
  [[ ${#targets[@]} == 1 ]] || { echo 'Set CAMERA_UI_PLUGIN_DIR to the active, extracted plugin directory.' >&2; exit 1; }
  target=$(realpath "${targets[0]}")
  python3 - "$target/package.json" <<'PY'
import json, sys
p = json.load(open(sys.argv[1]))
if (p['name'], p['version']) != ('@chrisalvir1/camera-ui-homekit-4k', '0.8.1'):
    sys.exit('Expected the installed HomeKit 4K v0.8.1 package')
PY
  drop="/etc/systemd/system/$unit.d/90-homekit4k-jardin-cmaf.conf"
  [[ ! -e $drop ]]
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  for f in "${files[@]}"; do
    [[ -f $target/$f && ! -L $target/$f ]]
    mkdir -p "$work/$(dirname "$f")"
    unzip -p "$archive" "$f" > "$work/$f"
    [[ -s $work/$f ]]
  done
  grep -q HOMEKIT4K_CMAF_CAMERA_ID "$work/dist/index.js"
  install -d -m 700 "$state"
  printf '%s\n' "$unit" "$target" > "$state/locations"
  if [[ -f $target/bundle.zip ]]; then files+=(bundle.zip); cp "$archive" "$work/bundle.zip"; fi
  tar -C "$target" -cf "$state/original.tar" "${files[@]}"
else
  [[ -f $state/original.tar ]]
  mapfile -t locations < "$state/locations"
  unit=${locations[0]}
  target=${locations[1]}
  drop="/etc/systemd/system/$unit.d/90-homekit4k-jardin-cmaf.conf"
fi

restore() {
  systemctl stop "$unit" && tar -C "$target" -xpf "$state/original.tar" &&
    rm -f "$drop" && systemctl daemon-reload && systemctl start "$unit"
}
case "$action" in
  rollback)
    restore
    mv "$state" "$state.restored.$(date +%s)"
    exit ;;
  install|clear|encrypt) ;;
  *) echo "Unknown action: $action" >&2; exit 1 ;;
esac
mode=1
if [[ $action == clear ]]; then mode=0; fi
trap 'echo "Pilot failed, restoring saved runtime" >&2; restore' ERR
systemctl stop "$unit"
if [[ $action == install ]]; then
  for f in "${files[@]}"; do
    cp "$work/$f" "$target/$f"
  done
fi
mkdir -p "$(dirname "$drop")"
printf '[Service]\nEnvironment="HOMEKIT4K_CMAF_CAMERA_ID=%s"\nEnvironment="HOMEKIT4K_CMAF_ENCRYPT=%s"\n' "$camera" "$mode" > "$drop"
systemctl daemon-reload
systemctl start "$unit"
systemctl is-active --quiet "$unit"
printf 'Pilot configured for %s (encrypt=%s), service %s\n' "$camera" "$mode" "$unit"
