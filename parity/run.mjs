#!/usr/bin/env node
/**
 * Deterministic Native == Wasm Differential Parity Harness for blooddoom.
 * Verifies WAD parsing, player physics/collision, and byte-exact 320x200 RGBA
 * framebuffer hashes across Native CLI (dist/blooddoom) and Wasm (dist/blooddoom.wasm).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const nativeBin = join(rootDir, 'dist', 'blooddoom');
const wasmPath = join(rootDir, 'dist', 'blooddoom.wasm');

const FB_BYTES = 320 * 200 * 4;

// Input bitmasks matching core/src/engine.blood
const FWD = 1;
const BACK = 2;
const LEFT = 4;
const RIGHT = 8;
const SLEFT = 16;
const SRIGHT = 32;

const cases = [
  { name: 'spawn frame (0 ticks)', seq: [] },
  { name: 'walk forward 10 ticks', seq: Array(10).fill(FWD) },
  { name: 'turn left + strafe right 12 ticks', seq: Array(12).fill(LEFT | SRIGHT) },
  { name: 'turn right + forward 15 ticks', seq: Array(15).fill(RIGHT | FWD) },
  { name: 'collision clamp against south wall (40 ticks back)', seq: Array(40).fill(BACK) },
  { name: 'complex movement path (30 ticks)', seq: [FWD, FWD, LEFT, LEFT, FWD | SLEFT, FWD | SLEFT, RIGHT, RIGHT, RIGHT, FWD, FWD, FWD, BACK, SRIGHT, SRIGHT] },
];

function runNative(seq) {
  const arg = seq.length ? seq.join(',') : 'none';
  const res = spawnSync(nativeBin, ['--run-seq', arg], { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`native failed (status=${res.status}): ${res.stderr}`);
  }
  return JSON.parse(res.stdout);
}

async function createWasmRunner() {
  const bytes = readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === 'function') e.__wasm_call_ctors();
  const dec = new TextDecoder();

  return function runWasm(seq) {
    const inBytes = Uint8Array.from(seq);
    const inPtr = inBytes.length ? (e.blood_alloc(inBytes.length, 16) >>> 0) : 0;
    const rgbaPtr = e.blood_alloc(FB_BYTES, 16) >>> 0;
    const statusCap = 8192;
    const statusPtr = e.blood_alloc(statusCap, 16) >>> 0;
    try {
      if (inBytes.length) new Uint8Array(e.memory.buffer, inPtr, inBytes.length).set(inBytes);
      const n = Number(e.blooddoom_run_seq(0, 0, inPtr, inBytes.length, rgbaPtr, FB_BYTES, statusPtr, statusCap));
      if (n < 0) throw new Error(`blooddoom_run_seq error code ${n}`);
      const status = JSON.parse(dec.decode(new Uint8Array(e.memory.buffer, statusPtr, n)));
      return status;
    } finally {
      if (inPtr) e.blood_free(inPtr, inBytes.length);
      e.blood_free(rgbaPtr, FB_BYTES);
      e.blood_free(statusPtr, statusCap);
    }
  };
}

async function main() {
  if (!existsSync(nativeBin) || !existsSync(wasmPath)) {
    console.error('Missing build artifacts; run ./scripts/build.sh first.');
    process.exit(1);
  }
  const runWasm = await createWasmRunner();
  let passed = 0;
  let failed = 0;

  for (const c of cases) {
    const nRes = runNative(c.seq);
    const wRes = runWasm(c.seq);
    if (JSON.stringify(nRes) === JSON.stringify(wRes) && nRes.frame_hash !== 0) {
      passed++;
      console.log(`  PASS  ${c.name.padEnd(48)} hash=${nRes.frame_hash} pos=(${nRes.player_x},${nRes.player_y})`);
    } else {
      failed++;
      console.error(`  FAIL  ${c.name}\n    native: ${JSON.stringify(nRes)}\n    wasm:   ${JSON.stringify(wRes)}`);
    }
  }

  console.log(`\n=== blooddoom Native == Wasm Deterministic Framebuffer Parity: ${passed}/${cases.length} ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
