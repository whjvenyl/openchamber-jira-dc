#!/usr/bin/env bash
# Regenerate the README screenshots from docs/index.html using headless Chrome.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHROME="${CHROME:-$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)}"
if [ -z "$CHROME" ]; then
  echo "No Chrome/Chromium found. Set CHROME=/path/to/chrome." >&2
  exit 1
fi
OUT="$ROOT/docs/screenshots"
mkdir -p "$OUT"

shoot() {
  local shot="$1" width="$2" height="$3" file="$4"
  "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=2 --window-size="${width},${height}" \
    --virtual-time-budget=1400 \
    --screenshot="$OUT/$file" "file://$ROOT/docs/index.html?shot=${shot}" >/dev/null 2>&1
}

# Panel shots share one viewport so the README grid has identical size and zoom.
shoot list     480 900  rail-list.png
shoot project  480 900  project-filter.png
shoot people   480 900  people-search.png
shoot preview  480 900  issue-preview.png
shoot inline   480 900  inline-edit.png
shoot labels   480 900  label-picker.png
shoot assignee 480 900  assignee-picker.png
shoot mention  480 900  mention-picker.png
shoot create   480 900  create-dialog.png
shoot board   1080 720  board.png

echo "Wrote screenshots to $OUT"
