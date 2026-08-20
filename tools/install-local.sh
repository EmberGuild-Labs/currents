#!/usr/bin/env bash
# Install the freshly built arm64 build into /Applications.
#
# Installs from the DMG rather than from dist/mac-arm64/, because that staging
# folder is deleted after every build (see the postdist script) — the DMG is the
# artifact that actually sticks around.
#
#   bash tools/install-local.sh            # newest arm64 dmg in dist/
#   bash tools/install-local.sh path.dmg   # a specific one
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="Currents.app"
TARGET="/Applications/$APP_NAME"

DMG="${1:-}"
if [ -z "$DMG" ]; then
  DMG=$(ls -t "$ROOT"/dist/Currents-*-arm64.dmg 2>/dev/null | head -1 || true)
fi
if [ -z "$DMG" ] || [ ! -f "$DMG" ]; then
  echo "no arm64 dmg found in dist/ — run 'npm run dist' first" >&2
  exit 1
fi
echo "installing from $(basename "$DMG")"

MNT=$(mktemp -d /tmp/currents-mnt.XXXXXX)
cleanup() { hdiutil detach "$MNT" -quiet 2>/dev/null || true; rmdir "$MNT" 2>/dev/null || true; }
trap cleanup EXIT

hdiutil attach "$DMG" -mountpoint "$MNT" -nobrowse -quiet
SRC="$MNT/$APP_NAME"
[ -d "$SRC" ] || { echo "no $APP_NAME inside the dmg" >&2; exit 1; }

# Stage beside the target first, so a failed copy can't leave /Applications
# without a working app.
STAGE="/Applications/.$APP_NAME.incoming"
rm -rf "$STAGE"
cp -R "$SRC" "$STAGE"

if pgrep -f "$TARGET/Contents/MacOS/" >/dev/null 2>&1; then
  echo "quitting the running copy first"
  osascript -e 'tell application "Currents" to quit' >/dev/null 2>&1 || true
  sleep 2
fi

rm -rf "$TARGET"
mv "$STAGE" "$TARGET"

# Unsigned build: clear the quarantine flag so Gatekeeper doesn't block launch.
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

VER=$(defaults read "$TARGET/Contents/Info.plist" CFBundleShortVersionString)
echo "installed $TARGET (version $VER)"
