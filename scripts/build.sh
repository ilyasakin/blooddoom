#!/usr/bin/env sh
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.blood/bin:$PATH"

mkdir -p "$ROOT/dist"
cd "$ROOT"

echo "Building native CLI -> dist/blooddoom"
blood build blooddoom.cli.main -o dist/blooddoom

echo "Building zero-import Wasm -> dist/blooddoom.wasm"
BLOOD_WASM_LD="$ROOT/scripts/wasm-ld" blood build blooddoom.wasm --target wasm32-unknown-unknown --emit cdylib -o dist/blooddoom.wasm

cp dist/blooddoom.wasm web/blooddoom.wasm
ls -lh dist/blooddoom dist/blooddoom.wasm
