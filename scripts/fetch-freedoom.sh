#!/usr/bin/env bash
set -euo pipefail

# Downloads open-source Freedoom Phase 1 (freedoom1.wad, BSD-3-Clause)
# from the official Freedoom GitHub releases into assets/freedoom1.wad.
# Idempotent: skips download if a verified IWAD containing E1M1 is already present.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT_DIR="$REPO_ROOT/assets"
OUT_WAD="$OUT_DIR/freedoom1.wad"
VERSION="${FREEDOOM_VERSION:-0.13.0}"
ZIP_URL="https://github.com/freedoom/freedoom/releases/download/v${VERSION}/freedoom-${VERSION}.zip"

verify_wad() {
  local path="$1"
  [ -f "$path" ] || return 1
  local size
  size="$(wc -c < "$path" | tr -d ' ')"
  [ "$size" -gt 1000000 ] || return 1
  # Verify IWAD magic (bytes 0..4) and E1M1 directory lump presence
  local magic
  magic="$(head -c 4 "$path" | LC_ALL=C tr -cd 'A-Z')"
  [ "$magic" = "IWAD" ] || return 1
  LC_ALL=C grep -aq "E1M1" "$path" || return 1
  return 0
}

if verify_wad "$OUT_WAD"; then
  echo "Verified existing Freedoom Phase 1 IWAD: $OUT_WAD ($(wc -c < "$OUT_WAD" | tr -d ' ') bytes)"
  exit 0
fi

# Check common local cache/repo path before downloading over network
if [ -n "${FREEDOOM_CACHE_WAD:-}" ] && verify_wad "$FREEDOOM_CACHE_WAD"; then
  mkdir -p "$OUT_DIR"
  cp "$FREEDOOM_CACHE_WAD" "$OUT_WAD"
  echo "Copied verified Freedoom Phase 1 IWAD from $FREEDOOM_CACHE_WAD -> $OUT_WAD"
  exit 0
fi

mkdir -p "$OUT_DIR"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/freedoom-fetch.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "Downloading Freedoom v${VERSION} (BSD-3-Clause) from ${ZIP_URL}..."
curl -fsSL --max-time 180 "$ZIP_URL" -o "$TMP_DIR/freedoom.zip"

echo "Extracting freedoom1.wad..."
unzip -q -j "$TMP_DIR/freedoom.zip" "*/freedoom1.wad" -d "$TMP_DIR"

if ! verify_wad "$TMP_DIR/freedoom1.wad"; then
  echo "ERROR: extracted freedoom1.wad failed IWAD / E1M1 verification" >&2
  exit 1
fi

mv "$TMP_DIR/freedoom1.wad" "$OUT_WAD"
echo "Saved verified Freedoom Phase 1 IWAD: $OUT_WAD ($(wc -c < "$OUT_WAD" | tr -d ' ') bytes)"
