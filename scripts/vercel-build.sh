#!/usr/bin/env bash
set -euo pipefail

# Vercel-safe build script for blooddoom:
# 1. Uses `blood` (installing Linux x86_64 v0.0.30 if missing and wasm-ld is available)
#    to compile web/blooddoom.wasm, or falls back cleanly to prebuilt web/blooddoom.wasm.
# 2. Fetches open-source Freedoom Phase 1 (freedoom1.wad, BSD-3-Clause) into
#    web/assets/freedoom1.wad so public deployments play Freedoom E1M1 out of the box
#    without committing multi-MB WAD binaries or copyrighted assets to git.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/.blood/bin:$PATH"

BLOOD_VERSION="${BLOOD_VERSION:-0.0.30}"
BLOOD_LINUX_X86_64_SHA256="${BLOOD_LINUX_X86_64_SHA256:-634709a5df3dcea0b6922ad6d48c426cfe92987f1457c4a13e678ab4915cf1ab}"

has_wasm_ld() {
  if command -v wasm-ld >/dev/null 2>&1; then return 0; fi
  if [ -x /opt/homebrew/opt/lld/bin/wasm-ld ]; then return 0; fi
  for c in "$HOME/.rustup/toolchains/"*/lib/rustlib/*/bin/rust-lld; do
    if [ -x "$c" ]; then return 0; fi
  done
  return 1
}

install_blood_linux_x86_64() {
  local platform
  platform="$(uname -sm)"
  if [ "$platform" != "Linux x86_64" ]; then
    return 1
  fi
  local dir="$HOME/.blood"
  if [ -x "$dir/bin/blood" ]; then
    return 0
  fi
  echo "Installing Blood v${BLOOD_VERSION} (linux-x86_64)..."
  local tmp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/blood-install.XXXXXX")"
  trap 'rm -rf "$tmp"' RETURN
  local archive="blood-${BLOOD_VERSION}-linux-x86_64.tar.gz"
  local base="https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}"
  curl -fsSL --max-time 120 "$base/$archive" -o "$tmp/$archive"
  if [ "$BLOOD_VERSION" = "0.0.30" ] && [ -n "$BLOOD_LINUX_X86_64_SHA256" ]; then
    printf '%s  %s\n' "$BLOOD_LINUX_X86_64_SHA256" "$archive" > "$tmp/archive.sha256"
  else
    curl -fsSL --max-time 60 "$base/SHA256SUMS.txt" -o "$tmp/SHA256SUMS.txt"
    grep "  ${archive}\$" "$tmp/SHA256SUMS.txt" > "$tmp/archive.sha256"
  fi
  (
    cd "$tmp"
    sha256sum -c archive.sha256
  )
  mkdir -p "$dir/bin"
  tar -xzf "$tmp/$archive" -C "$tmp"
  if [ -x "$tmp/blood" ] && [ -s "$tmp/std-store/sysroot.k2" ]; then
    mv "$tmp/blood" "$dir/bin/blood"
    rm -rf "$dir/bin/std-store"
    mv "$tmp/std-store" "$dir/bin/std-store"
    export PATH="$dir/bin:$PATH"
    return 0
  fi
  return 1
}

if ! command -v blood >/dev/null 2>&1 && has_wasm_ld; then
  install_blood_linux_x86_64 || echo "INFO: Blood Linux x86_64 install skipped; using prebuilt web/blooddoom.wasm"
fi

if command -v blood >/dev/null 2>&1 && has_wasm_ld; then
  echo "Building zero-import Wasm -> dist/blooddoom.wasm & web/blooddoom.wasm"
  mkdir -p "$ROOT/dist"
  BLOOD_WASM_LD="$ROOT/scripts/wasm-ld" blood build blooddoom.wasm --target wasm32-unknown-unknown --emit cdylib -o "$ROOT/dist/blooddoom.wasm"
  cp "$ROOT/dist/blooddoom.wasm" "$ROOT/web/blooddoom.wasm"
else
  echo "Using prebuilt web/blooddoom.wasm"
fi

if [ ! -s "$ROOT/web/blooddoom.wasm" ]; then
  echo "ERROR: web/blooddoom.wasm is missing or empty" >&2
  exit 1
fi

# Verify Wasm binary magic (\0asm)
MAGIC_HEX="$(od -An -tx1 -N4 "$ROOT/web/blooddoom.wasm" | tr -d ' \n')"
if [ "$MAGIC_HEX" != "0061736d" ]; then
  echo "ERROR: web/blooddoom.wasm has invalid Wasm magic ($MAGIC_HEX)" >&2
  exit 1
fi

# Bundle official DOOM Shareware v1.9 (freely redistributable shareware, SHA-1 verified)
# and open-source Freedoom Phase 1 (BSD-3-Clause) into web/assets/ at build time
# without committing multi-MB WAD binaries to git.
mkdir -p "$ROOT/web/assets"
if [ ! -s "$ROOT/web/assets/doom1.wad" ]; then
  if "$ROOT/scripts/fetch-doom-shareware.sh"; then
    cp "$ROOT/assets/doom1.wad" "$ROOT/web/assets/doom1.wad"
    echo "Bundled DOOM Shareware v1.9 -> web/assets/doom1.wad"
  else
    echo "WARN: Could not fetch doom1.wad; will fall back to Freedoom / demo IWAD" >&2
  fi
fi
if [ ! -s "$ROOT/web/assets/freedoom1.wad" ]; then
  if "$ROOT/scripts/fetch-freedoom.sh"; then
    cp "$ROOT/assets/freedoom1.wad" "$ROOT/web/assets/freedoom1.wad"
    echo "Bundled open-source Freedoom Phase 1 -> web/assets/freedoom1.wad"
  else
    echo "WARN: Could not fetch freedoom1.wad; web/ will fall back to built-in demo IWAD" >&2
  fi
fi

ls -lh "$ROOT/web/blooddoom.wasm" "$ROOT/web/assets"
