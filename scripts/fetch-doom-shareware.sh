#!/usr/bin/env bash
set -euo pipefail

# Downloads the official DOOM Shareware v1.9 IWAD (DOOM1.WAD, Episode 1:
# Knee-Deep in the Dead, 4,196,020 bytes) into assets/doom1.wad and verifies
# its canonical SHA-1 checksum (5b2e249b9c5133ec987b3ea77596381dc0d6bc1d).
# Idempotent: skips download if a verified DOOM1.WAD is already present.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT_DIR="$REPO_ROOT/assets"
OUT_WAD="$OUT_DIR/doom1.wad"
EXPECTED_SHA1="5b2e249b9c5133ec987b3ea77596381dc0d6bc1d"
ZIP_URL="${DOOM_SHAREWARE_URL:-https://archive.org/download/DoomsharewareEpisode/doom.ZIP}"

sha1_of() {
  if command -v sha1sum >/dev/null 2>&1; then
    sha1sum "$1" | awk '{print $1}'
  else
    shasum -a 1 "$1" | awk '{print $1}'
  fi
}

verify_wad() {
  local path="$1"
  [ -f "$path" ] || return 1
  local got
  got="$(sha1_of "$path")"
  [ "$got" = "$EXPECTED_SHA1" ]
}

if verify_wad "$OUT_WAD"; then
  echo "Verified existing DOOM Shareware v1.9 IWAD: $OUT_WAD ($(wc -c < "$OUT_WAD" | tr -d ' ') bytes, sha1=$EXPECTED_SHA1)"
  exit 0
fi

mkdir -p "$OUT_DIR"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/doom1-fetch.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "Downloading DOOM Shareware v1.9 archive from ${ZIP_URL}..."
curl -fsSL --max-time 120 "$ZIP_URL" -o "$TMP_DIR/doom.zip"

echo "Extracting DOOM1.WAD..."
if command -v bsdtar >/dev/null 2>&1; then
  bsdtar -xf "$TMP_DIR/doom.zip" -C "$TMP_DIR"
else
  unzip -q "$TMP_DIR/doom.zip" -d "$TMP_DIR"
fi

FOUND_WAD="$(find "$TMP_DIR" -iname "doom1.wad" | head -n 1)"
if [ -z "$FOUND_WAD" ] || ! verify_wad "$FOUND_WAD"; then
  echo "ERROR: extracted DOOM1.WAD failed SHA-1 verification (expected $EXPECTED_SHA1)" >&2
  exit 1
fi

mv "$FOUND_WAD" "$OUT_WAD"
echo "Saved verified DOOM Shareware v1.9 IWAD: $OUT_WAD ($(wc -c < "$OUT_WAD" | tr -d ' ') bytes, sha1=$EXPECTED_SHA1)"
