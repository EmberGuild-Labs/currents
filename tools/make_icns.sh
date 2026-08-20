#!/usr/bin/env bash
# Build build/icon.icns from one of the icon candidates.
#
#   bash tools/make_icns.sh 03-breadboard
#
# Icons that define a small-size variant (see SMALL_VARIANTS in make_icons.py)
# get their simplified artwork at 16/32/64 px automatically — the detailed art
# aliases into mush at those sizes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEY="${1:-03-breadboard}"
SET="$ROOT/build/icon.iconset"

rm -rf "$SET"
python3 "$ROOT/tools/make_icons.py" --iconset "$KEY" "$SET"
iconutil -c icns "$SET" -o "$ROOT/build/icon.icns"
rm -rf "$SET"
echo "wrote $ROOT/build/icon.icns  (from $KEY)"
