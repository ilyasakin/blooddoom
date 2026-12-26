#!/usr/bin/env node
/**
 * Deterministic Native == Wasm Differential Parity Harness for blooddoom.
 * Verifies:
 *   1. Zero-import WebAssembly module (`WebAssembly.Module.imports === []`).
 *   2. 3-way byte-exact parity across:
 *      - Native CLI (`dist/blooddoom --run-seq`)
 *      - Wasm batch (`blooddoom_run_seq` / `blooddoom_run_seq_ex`)
 *      - Wasm persistent (`blooddoom_create` + `blooddoom_snapshot` / `blooddoom_step` + `blooddoom_destroy`)
 *   3. Fast interactive Wasm exports (`blooddoom_tick_only` + `blooddoom_render_interp`)
 *      produce byte-exact 320x200 RGBA pixels matching `blooddoom_step` at alpha=1.0, extra_yaw=0.
 *   4. Authentic WAD `.MUS` / MIDI music & DMX `DS*` PCM SFX parsing (`web/doom-audio.js`).
 *   5. Both built-in demo WAD, DOOM Shareware v1.9 (`doom1.wad`) E1M1, and Freedoom Phase 1 (`freedoom1.wad`) E1M1,
 *      plus persistent Wasm frame-time benchmarks (`blooddoom_step` & `blooddoom_render_interp`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  EPISODE4_SPMUS,
  SFX_ID,
  SFX_ID_TABLE,
  decodeDmxSound,
  mapNameToMusicLump,
  parseMus,
  parseMusicLump,
  parseWadAudioLumps,
} from '../web/doom-audio.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const nativeBin = join(rootDir, 'dist', 'blooddoom');
const wasmPath = join(rootDir, 'dist', 'blooddoom.wasm');

const FB_BYTES = 320 * 200 * 4;
const STATUS_CAP = 32768;

// Input bitmasks matching core/src/game.blood
const FWD = 1;
const BACK = 2;
const LEFT = 4;
const RIGHT = 8;
const SLEFT = 16;
const SRIGHT = 32;
const USE = 64;
const FIRE = 128;
const RUN = 256;
const WPN1 = 512;
const WPN2 = 1024;
const WPN3 = 2048;
const WPN5 = 8192;

const demoCases = [
  { name: 'demo: spawn frame (0 ticks)', seq: [] },
  { name: 'demo: walk forward 10 ticks', seq: Array(10).fill(FWD) },
  { name: 'demo: turn left + strafe right 12 ticks', seq: Array(12).fill(LEFT | SRIGHT) },
  { name: 'demo: turn right + forward 15 ticks', seq: Array(15).fill(RIGHT | FWD) },
  { name: 'demo: collision clamp south wall (40 ticks)', seq: Array(40).fill(BACK) },
  { name: 'demo: complex movement path (15 ticks)', seq: [FWD, FWD, LEFT, LEFT, FWD | SLEFT, FWD | SLEFT, RIGHT, RIGHT, RIGHT, FWD, FWD, FWD, BACK, SRIGHT, SRIGHT] },
  { name: 'demo: fire + use + run + weapon switch (16 ticks)', seq: [FIRE, 0, 0, USE, FWD | RUN, FWD | RUN, WPN1, FIRE, 0, WPN2, FIRE, 0, LEFT, FWD, USE, 0] },
];

const freedoomCases = [
  { name: 'freedoom E1M1: spawn frame (0 ticks)', seq: [] },
  { name: 'freedoom E1M1: walk forward 25 ticks', seq: Array(25).fill(FWD) },
  { name: 'freedoom E1M1: turn left + strafe 20 ticks', seq: Array(20).fill(LEFT | SRIGHT) },
  { name: 'freedoom E1M1: sprint + fire pistol (20 ticks)', seq: [FWD | RUN, FWD | RUN, FIRE, FWD, 0, 0, FIRE, 0, RIGHT, RIGHT, FWD | RUN, FWD | RUN, FIRE, 0, 0, FWD, FWD, SLEFT, SLEFT, 0] },
  { name: 'freedoom E1M1: approach door + USE + enter (60 ticks)', seq: [...Array(22).fill(FWD | RUN), USE, 0, 0, 0, ...Array(34).fill(FWD)] },
  { name: 'freedoom E1M1: multi-tick combat & navigation (80 ticks)', seq: [
    ...Array(15).fill(FWD | RUN),
    FIRE, 0, 0, FIRE, 0,
    ...Array(10).fill(LEFT),
    ...Array(15).fill(FWD),
    USE, 0, WPN3, 0, FIRE, 0, 0,
    ...Array(12).fill(RIGHT | FWD),
    ...Array(16).fill(FWD | SRIGHT),
    ...Array(5).fill(BACK),
  ] },
];

const doom1Cases = [
  { name: 'doom1.wad E1M1: spawn frame (0 ticks)', seq: [] },
  { name: 'doom1.wad E1M1: walk into hangar (20 ticks)', seq: Array(20).fill(FWD) },
  { name: 'doom1.wad E1M1: sprint + fire + turn (30 ticks)', seq: [
    ...Array(10).fill(FWD | RUN),
    FIRE, 0, 0, FIRE, 0,
    ...Array(8).fill(LEFT),
    ...Array(7).fill(FWD),
  ] },
];

function findWad(filename) {
  const candidates = [
    join(rootDir, 'assets', filename),
    `/Users/ilyasakin/development/blooddoom/assets/${filename}`,
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function extractHashStr(rawJson) {
  const m = rawJson.match(/"frame_hash":(\d+)/);
  return m ? m[1] : '0';
}

function runNative(seq, wadPath = null, extraArgs = []) {
  const arg = seq.length ? seq.join(',') : 'none';
  const args = ['--run-seq', arg];
  if (wadPath) args.push(wadPath);
  for (const a of extraArgs) args.push(a);
  const res = spawnSync(nativeBin, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`native failed (status=${res.status}): ${res.stderr}`);
  }
  const raw = res.stdout.trim();
  return { raw, status: JSON.parse(raw), hashStr: extractHashStr(raw) };
}

async function createWasmHarness() {
  const bytes = readFileSync(wasmPath);
  const mod = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length !== 0) {
    throw new Error(`Expected zero Wasm imports, found: ${JSON.stringify(imports)}`);
  }
  const instance = await WebAssembly.instantiate(mod, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === 'function') e.__wasm_call_ctors();
  const dec = new TextDecoder();
  const enc = new TextEncoder();

  const rgbaPtr = e.blood_alloc(FB_BYTES, 16) >>> 0;
  const statusPtr = e.blood_alloc(STATUS_CAP, 16) >>> 0;

  function allocWad(wadBytes) {
    if (!wadBytes || wadBytes.length === 0) return { ptr: 0, len: 0 };
    const ptr = e.blood_alloc(wadBytes.length, 16) >>> 0;
    new Uint8Array(e.memory.buffer, ptr, wadBytes.length).set(wadBytes);
    return { ptr, len: wadBytes.length };
  }

  function runBatch(seq, wadBytes = null) {
    const wad = allocWad(wadBytes);
    const fitsU8 = seq.every((v) => v >= 0 && v <= 255);
    const inArr = fitsU8 ? Uint8Array.from(seq) : Uint32Array.from(seq);
    const inBytes = inArr.byteLength;
    const inPtr = inBytes ? (e.blood_alloc(inBytes, 16) >>> 0) : 0;
    try {
      if (inBytes) {
        if (fitsU8) {
          new Uint8Array(e.memory.buffer, inPtr, inArr.length).set(inArr);
        } else {
          new Uint32Array(e.memory.buffer, inPtr, inArr.length).set(inArr);
        }
      }
      const n = fitsU8
        ? Number(e.blooddoom_run_seq(wad.ptr, wad.len, inPtr, inArr.length, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP))
        : Number(e.blooddoom_run_seq_ex(wad.ptr, wad.len, inPtr, inArr.length, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
      if (n < 0) throw new Error(`blooddoom_run_seq(_ex) error code ${n}`);
      const raw = dec.decode(new Uint8Array(e.memory.buffer, statusPtr, n)).trim();
      const status = JSON.parse(raw);
      const rgba = Buffer.from(new Uint8Array(e.memory.buffer, rgbaPtr, FB_BYTES));
      return { raw, status, hashStr: extractHashStr(raw), rgba };
    } finally {
      if (inPtr) e.blood_free(inPtr, inBytes);
      if (wad.ptr) e.blood_free(wad.ptr, wad.len);
    }
  }

  function runPersistent(seq, wadBytes = null) {
    const wad = allocWad(wadBytes);
    let handle = 0n;
    try {
      handle = e.blooddoom_create(wad.ptr, wad.len);
      if (handle === 0n) throw new Error('blooddoom_create returned 0');
    } finally {
      if (wad.ptr) e.blood_free(wad.ptr, wad.len);
    }
    try {
      let n;
      if (seq.length === 0) {
        n = Number(e.blooddoom_snapshot(handle, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
      } else {
        for (const mask of seq) {
          n = Number(e.blooddoom_step(handle, mask >>> 0, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
          if (n < 0) throw new Error(`blooddoom_step error code ${n}`);
        }
      }
      if (n < 0) throw new Error(`blooddoom_snapshot error code ${n}`);
      const raw = dec.decode(new Uint8Array(e.memory.buffer, statusPtr, n)).trim();
      const status = JSON.parse(raw);
      const rgba = Buffer.from(new Uint8Array(e.memory.buffer, rgbaPtr, FB_BYTES));
      return { raw, status, hashStr: extractHashStr(raw), rgba };
    } finally {
      const d = Number(e.blooddoom_destroy(handle));
      if (d !== 0) throw new Error(`blooddoom_destroy failed (${d})`);
    }
  }

  function hasFastExports() {
    return (
      typeof e.blooddoom_tick_only === 'function' &&
      typeof e.blooddoom_render_interp === 'function'
    );
  }

  function hasExtendedExports() {
    return (
      typeof e.blooddoom_save === 'function' &&
      typeof e.blooddoom_load === 'function' &&
      typeof e.blooddoom_cheat === 'function' &&
      typeof e.blooddoom_command === 'function' &&
      typeof e.blooddoom_add_pwad === 'function' &&
      typeof e.blooddoom_drain_sfx === 'function'
    );
  }

  function snapshotHandle(handle) {
    const n = Number(e.blooddoom_snapshot(handle, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
    if (n < 0) throw new Error(`blooddoom_snapshot error code ${n}`);
    const raw = dec.decode(new Uint8Array(e.memory.buffer, statusPtr, n)).trim();
    const status = JSON.parse(raw);
    const rgba = Buffer.from(new Uint8Array(e.memory.buffer, rgbaPtr, FB_BYTES));
    return { raw, status, hashStr: extractHashStr(raw), rgba };
  }

  function saveHandle(handle) {
    let cap = 262144;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ptr = e.blood_alloc(cap, 16) >>> 0;
      try {
        const n = Number(e.blooddoom_save(handle, ptr, cap));
        if (n >= 0) {
          return dec.decode(new Uint8Array(e.memory.buffer, ptr, n));
        }
        if (attempt === 0 && -n > cap) {
          cap = -n;
          continue;
        }
        throw new Error(`blooddoom_save failed (${n})`);
      } finally {
        e.blood_free(ptr, cap);
      }
    }
    throw new Error('blooddoom_save failed');
  }

  function loadHandle(handle, json) {
    const buf = enc.encode(json);
    const ptr = e.blood_alloc(buf.length, 16) >>> 0;
    try {
      new Uint8Array(e.memory.buffer, ptr, buf.length).set(buf);
      const rc = Number(e.blooddoom_load(handle, ptr, buf.length));
      if (rc < 0) throw new Error(`blooddoom_load failed (${rc})`);
    } finally {
      e.blood_free(ptr, buf.length);
    }
  }

  function cheatHandle(handle, code) {
    const buf = enc.encode(code);
    const ptr = e.blood_alloc(buf.length, 16) >>> 0;
    try {
      new Uint8Array(e.memory.buffer, ptr, buf.length).set(buf);
      const n = Number(e.blooddoom_cheat(handle, ptr, buf.length, statusPtr, STATUS_CAP));
      if (n < 0) throw new Error(`blooddoom_cheat failed (${n})`);
      return n > 0 ? dec.decode(new Uint8Array(e.memory.buffer, statusPtr, n)) : '';
    } finally {
      e.blood_free(ptr, buf.length);
    }
  }

  function runExtendedScenario(wadBytes, opts = {}) {
    const wad = allocWad(wadBytes);
    let handle = 0n;
    try {
      handle = e.blooddoom_create(wad.ptr, wad.len);
      if (handle === 0n) throw new Error('blooddoom_create returned 0');
    } finally {
      if (wad.ptr) e.blood_free(wad.ptr, wad.len);
    }
    try {
      if (opts.warpCode) {
        const rc = Number(e.blooddoom_command(handle, 3, opts.warpCode));
        if (rc !== 1) throw new Error(`blooddoom_command warp ${opts.warpCode} failed (${rc})`);
      }
      let cheatMsg = '';
      if (opts.cheat) {
        cheatMsg = cheatHandle(handle, opts.cheat);
      }
      for (const mask of (opts.seq || [])) {
        const n = Number(e.blooddoom_step(handle, mask >>> 0, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
        if (n < 0) throw new Error(`blooddoom_step failed (${n})`);
      }
      let preSave = null;
      let savedJson = '';
      if (opts.saveRoundtrip) {
        preSave = snapshotHandle(handle);
        savedJson = saveHandle(handle);
        // Mutate engine state before loading back to prove load restores everything cleanly
        e.blooddoom_step(handle, BACK | LEFT | FIRE, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP);
        loadHandle(handle, savedJson);
      }
      const postLoad = opts.saveRoundtrip ? snapshotHandle(handle) : null;
      for (const mask of (opts.postSeq || [])) {
        const n = Number(e.blooddoom_step(handle, mask >>> 0, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
        if (n < 0) throw new Error(`blooddoom_step postSeq failed (${n})`);
      }
      const finalSnap = snapshotHandle(handle);
      return { ...finalSnap, preSave, postLoad, savedJson, cheatMsg };
    } finally {
      e.blooddoom_destroy(handle);
    }
  }

  function verifyAutomapAndDrainSfx(wadBytes = null) {
    const wad = allocWad(wadBytes);
    let handle = 0n;
    try {
      handle = e.blooddoom_create(wad.ptr, wad.len);
      if (handle === 0n) throw new Error('blooddoom_create returned 0');
    } finally {
      if (wad.ptr) e.blood_free(wad.ptr, wad.len);
    }
    try {
      const normal = snapshotHandle(handle);
      const modeOn = Number(e.blooddoom_command(handle, 1, 0));
      const amap = snapshotHandle(handle);
      const zoomRc = Number(e.blooddoom_command(handle, 2, 1));
      const modeOff = Number(e.blooddoom_command(handle, 1, 0));
      if (modeOn !== 1 || modeOff !== 0 || zoomRc !== 0) {
        throw new Error(`automap command failed: on=${modeOn}, off=${modeOff}, zoom=${zoomRc}`);
      }
      if (Buffer.compare(normal.rgba, amap.rgba) === 0) {
        throw new Error('automap toggle did not change framebuffer');
      }
      const sfxBits = Number(e.blooddoom_tick_only(handle, FIRE, 0));
      if (sfxBits < 0) throw new Error(`tick_only FIRE failed (${sfxBits})`);
      const dn = Number(e.blooddoom_drain_sfx(handle, statusPtr, STATUS_CAP));
      if (dn <= 0) throw new Error(`drain_sfx expected spatial events after FIRE, got ${dn}`);
      const drained = JSON.parse(dec.decode(new Uint8Array(e.memory.buffer, statusPtr, dn)));
      if (!Array.isArray(drained) || drained.length === 0 || drained[0].id !== SFX_ID.PISTOL) {
        throw new Error(`unexpected drained spatial_sfx: ${JSON.stringify(drained)}`);
      }
      const dn2 = Number(e.blooddoom_drain_sfx(handle, statusPtr, STATUS_CAP));
      if (dn2 !== 0) throw new Error(`second drain_sfx should be 0, got ${dn2}`);
    } finally {
      e.blooddoom_destroy(handle);
    }
  }

  function runFastInterp(seq, wadBytes = null) {
    const wad = allocWad(wadBytes);
    let handle = 0n;
    try {
      handle = e.blooddoom_create(wad.ptr, wad.len);
      if (handle === 0n) throw new Error('blooddoom_create returned 0');
    } finally {
      if (wad.ptr) e.blood_free(wad.ptr, wad.len);
    }
    try {
      let lastSfx = 0;
      for (const mask of seq) {
        const sfx = Number(e.blooddoom_tick_only(handle, mask >>> 0, 0));
        if (sfx < 0) throw new Error(`blooddoom_tick_only error code ${sfx}`);
        lastSfx = sfx >>> 0;
      }
      const n = Number(
        e.blooddoom_render_interp(handle, 1.0, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP),
      );
      if (n < 0) throw new Error(`blooddoom_render_interp error code ${n}`);
      const raw = dec.decode(new Uint8Array(e.memory.buffer, statusPtr, n)).trim();
      const status = JSON.parse(raw);
      const rgba = Buffer.from(new Uint8Array(e.memory.buffer, rgbaPtr, FB_BYTES));
      return { raw, status, lastSfx, rgba };
    } finally {
      const d = Number(e.blooddoom_destroy(handle));
      if (d !== 0) throw new Error(`blooddoom_destroy failed (${d})`);
    }
  }

  function benchmarkPersistent(wadBytes, frames = 120) {
    const wad = allocWad(wadBytes);
    const tCreate0 = performance.now();
    let handle = 0n;
    try {
      handle = e.blooddoom_create(wad.ptr, wad.len);
      if (handle === 0n) throw new Error('blooddoom_create failed during benchmark');
    } finally {
      if (wad.ptr) e.blood_free(wad.ptr, wad.len);
    }
    const createMs = performance.now() - tCreate0;
    try {
      // Warmup
      for (let i = 0; i < 10; i++) {
        e.blooddoom_step(handle, FWD, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP);
      }

      const t0 = performance.now();
      for (let i = 0; i < frames; i++) {
        const mask = i % 2 === 0 ? FWD : (FWD | RIGHT);
        const n = Number(e.blooddoom_step(handle, mask, 0, rgbaPtr, FB_BYTES, statusPtr, STATUS_CAP));
        if (n < 0) throw new Error(`benchmark step failed (${n})`);
      }
      const stepTotalMs = performance.now() - t0;

      let interpAvgMs = 0;
      let interpFps = 0;
      if (hasFastExports()) {
        const t1 = performance.now();
        for (let i = 0; i < frames; i++) {
          const wantStatus = (i % 4 === 0);
          if (wantStatus) {
            const sfx = Number(e.blooddoom_tick_only(handle, FWD, 0));
            if (sfx < 0) throw new Error(`benchmark tick_only failed (${sfx})`);
          }
          const alpha = (i % 4) / 4;
          const n = Number(
            e.blooddoom_render_interp(
              handle,
              alpha,
              0,
              rgbaPtr, FB_BYTES,
              wantStatus ? statusPtr : 0,
              wantStatus ? STATUS_CAP : 0,
            ),
          );
          if (n < 0) throw new Error(`benchmark render_interp failed (${n})`);
        }
        const interpTotalMs = performance.now() - t1;
        interpAvgMs = interpTotalMs / frames;
        interpFps = (frames * 1000) / interpTotalMs;
      }

      return {
        createMs,
        frames,
        totalMs: stepTotalMs,
        avgMs: stepTotalMs / frames,
        fps: (frames * 1000) / stepTotalMs,
        interpAvgMs,
        interpFps,
      };
    } finally {
      e.blooddoom_destroy(handle);
    }
  }

  return {
    runBatch,
    runPersistent,
    hasFastExports,
    hasExtendedExports,
    runFastInterp,
    runExtendedScenario,
    verifyAutomapAndDrainSfx,
    benchmarkPersistent,
  };
}

function verifyAudioQuirks() {
  // 1. Episode 4 spmus[] mapping
  if (mapNameToMusicLump('E4M1') !== 'D_E3M4' || mapNameToMusicLump('E4M9') !== 'D_E1M9') {
    throw new Error('Episode 4 spmus[] mapping failed');
  }
  if (Object.keys(EPISODE4_SPMUS).length !== 9) {
    throw new Error('Expected 9 Episode 4 spmus entries');
  }
  // 2. MUS controller bit-7 clamp to 0x7F
  const mus = new Uint8Array([
    0x4d, 0x55, 0x53, 0x1a, 4, 0, 16, 0, 1, 0, 0, 0, 0, 0, 0, 0,
    0x40, 3, 128, 0x60,
  ]);
  const parsed = parseMus(mus);
  if (!parsed.events[0] || parsed.events[0].value !== 127) {
    throw new Error(`MUS bit-7 clamp failed: got ${parsed.events[0]?.value}`);
  }
  // 3. 43 spatial SFX IDs defined
  if (Object.keys(SFX_ID).length !== 43 || Object.keys(SFX_ID_TABLE).length !== 43) {
    throw new Error('Expected 43 spatial SFX_ID entries');
  }
  console.log('  PASS  doom-audio.js quirks: MUS bit-7 clamp (0x7F), E4 spmus[] (9 tracks), 43 spatial SFX IDs');
}

function verifyWadAudio(wadBytes, label, expectedFormat) {
  const { music, sfx } = parseWadAudioLumps(wadBytes);
  const e1m1Lump = music.get(mapNameToMusicLump('E1M1'));
  if (!e1m1Lump) {
    throw new Error(`${label}: missing D_E1M1 music lump`);
  }
  const track = parseMusicLump(e1m1Lump);
  if (track.format !== expectedFormat) {
    throw new Error(`${label}: expected ${expectedFormat}, got ${track.format}`);
  }
  if (track.noteCount <= 0 || track.drumNoteCount <= 0 || !track.reachedEnd) {
    throw new Error(`${label}: invalid D_E1M1 parse (${JSON.stringify(track.header)})`);
  }
  const requiredSfx = ['DSPISTOL', 'DSSHOTGN', 'DSDOROPN', 'DSITEMUP'];
  for (const name of requiredSfx) {
    const raw = sfx.get(name);
    const dec = decodeDmxSound(raw);
    if (!dec || dec.samples.length === 0) {
      throw new Error(`${label}: failed to decode DMX SFX ${name}`);
    }
  }
  console.log(
    `  PASS  ${label} audio: ${music.size} tracks (D_E1M1 ${track.format}: ` +
    `${track.noteCount} notes, ${track.drumNoteCount} drums, ${track.durationSec.toFixed(1)}s), ` +
    `${sfx.size} DMX SFX lumps`
  );
}

async function main() {
  if (!existsSync(nativeBin) || !existsSync(wasmPath)) {
    console.error('Missing build artifacts; run ./scripts/build.sh first.');
    process.exit(1);
  }

  const wasm = await createWasmHarness();
  console.log('  PASS  WebAssembly.Module.imports == [] (zero-import Wasm)');
  if (!wasm.hasFastExports()) {
    throw new Error('Expected blooddoom_tick_only and blooddoom_render_interp Wasm exports');
  }
  console.log('  PASS  Fast interactive exports present (blooddoom_tick_only + blooddoom_render_interp)');
  if (!wasm.hasExtendedExports()) {
    throw new Error('Expected blooddoom_save/load/cheat/command/add_pwad/drain_sfx Wasm exports');
  }
  console.log('  PASS  Extended Wasm exports present (save, load, cheat, command, add_pwad, drain_sfx)');
  verifyAudioQuirks();
  wasm.verifyAutomapAndDrainSfx(null);
  console.log('  PASS  Wasm Automap toggle/zoom + drain_sfx spatial SFX queue verified');

  let passed = 0;
  let failed = 0;
  let totalCases = 0;

  function checkExtendedParity(name, wadPath, wadBytes, opts) {
    totalCases++;
    const extraArgs = [];
    if (opts.warpName) extraArgs.push('-warp', opts.warpName);
    if (opts.cheat) extraArgs.push('--cheat', opts.cheat);
    if (opts.saveRoundtrip) extraArgs.push('--save-roundtrip');
    if (opts.postSeq && opts.postSeq.length > 0) extraArgs.push('--post-seq', opts.postSeq.join(','));

    const nRes = runNative(opts.seq || [], wadPath, extraArgs);
    const wRes = wasm.runExtendedScenario(wadBytes, opts);
    let ok = nRes.raw === wRes.raw && nRes.hashStr !== '0';
    if (opts.saveRoundtrip) {
      const roundtripExact =
        wRes.preSave &&
        wRes.postLoad &&
        wRes.preSave.raw === wRes.postLoad.raw &&
        Buffer.compare(wRes.preSave.rgba, wRes.postLoad.rgba) === 0;
      // Also compare against uninterrupted run (without save/load)
      const combined = [...(opts.seq || []), ...(opts.postSeq || [])];
      const uninterrupted = wasm.runExtendedScenario(wadBytes, {
        warpCode: opts.warpCode,
        cheat: opts.cheat,
        seq: combined,
      });
      ok = ok && roundtripExact && wRes.raw === uninterrupted.raw && Buffer.compare(wRes.rgba, uninterrupted.rgba) === 0;
    }
    if (opts.expectMap) {
      ok = ok && wRes.status.map_name === opts.expectMap;
    }
    if (opts.expectCheat) {
      ok = ok && wRes.status.armor === 200 && (wRes.status.keys_mask & 7) === 7;
    }
    if (ok) {
      passed++;
      console.log(`  PASS  ${name.padEnd(56)} hash=${nRes.hashStr} map=${nRes.status.map_name}`);
    } else {
      failed++;
      console.error(`  FAIL  ${name}`);
      console.error(`    native: ${nRes.raw}`);
      console.error(`    wasm:   ${wRes.raw}`);
    }
  }

  function runSuite(cases, wadPath = null, wadBytes = null) {
    for (const c of cases) {
      const nRes = runNative(c.seq, wadPath);
      const bRes = wasm.runBatch(c.seq, wadBytes);
      const pRes = wasm.runPersistent(c.seq, wadBytes);

      const nJson = nRes.raw;
      const bJson = bRes.raw;
      const pJson = pRes.raw;
      const rgbaEq = Buffer.compare(bRes.rgba, pRes.rgba) === 0;

      let fastOk = true;
      if (wasm.hasFastExports()) {
        const fRes = wasm.runFastInterp(c.seq, wadBytes);
        const fastRgbaEq = Buffer.compare(pRes.rgba, fRes.rgba) === 0;
        const fastHashZero = fRes.status.frame_hash === 0;
        const fastPosEq =
          fRes.status.player_x === pRes.status.player_x &&
          fRes.status.player_y === pRes.status.player_y &&
          fRes.status.ticks === pRes.status.ticks;
        fastOk = fastRgbaEq && fastHashZero && fastPosEq;
      }

      if (nJson === bJson && nJson === pJson && rgbaEq && fastOk && nRes.hashStr !== '0') {
        passed++;
        console.log(`  PASS  ${c.name.padEnd(56)} hash=${nRes.hashStr} pos=(${nRes.status.player_x},${nRes.status.player_y})`);
      } else {
        failed++;
        console.error(`  FAIL  ${c.name}`);
        console.error(`    native:     ${nJson}`);
        console.error(`    wasm batch: ${bJson}`);
        console.error(`    wasm pers.: ${pJson}`);
        console.error(`    rgba exact: ${rgbaEq}, fastOk: ${fastOk}`);
      }
    }
  }

  totalCases += demoCases.length;
  runSuite(demoCases);
  checkExtendedParity('demo: save/load deterministic roundtrip (25 ticks)', null, null, {
    seq: [FWD, FWD, RIGHT, FIRE, 0, 0, FWD | RUN, USE, 0, FWD],
    saveRoundtrip: true,
    postSeq: [FWD, LEFT, FIRE, 0, 0, FWD, SRIGHT, FWD, 0, 0, WPN1, FIRE, 0, WPN2, 0],
  });
  checkExtendedParity('demo: IDKFA cheat + weapon 5 rocket switch (10 ticks)', null, null, {
    cheat: 'IDKFA',
    seq: [WPN5, 0, 0, FWD, FWD, RIGHT, 0, 0, FWD, 0],
    expectCheat: true,
  });

  const doom1Path = findWad('doom1.wad');
  if (doom1Path) {
    const wadBytes = readFileSync(doom1Path);
    console.log(`\n--- DOOM Shareware v1.9 E1M1 Differential Parity (${doom1Path}, ${(wadBytes.length / 1048576).toFixed(2)} MiB) ---`);
    verifyWadAudio(wadBytes, 'doom1.wad', 'mus');
    totalCases += doom1Cases.length;
    runSuite(doom1Cases, doom1Path, wadBytes);
    checkExtendedParity('doom1.wad: warp E1M2 + walk 15 ticks', doom1Path, wadBytes, {
      warpName: 'E1M2',
      warpCode: 12,
      seq: Array(15).fill(FWD),
      expectMap: 'E1M2',
    });
    checkExtendedParity('doom1.wad: warp E1M8 + walk 15 ticks', doom1Path, wadBytes, {
      warpName: 'E1M8',
      warpCode: 18,
      seq: Array(15).fill(FWD),
      expectMap: 'E1M8',
    });
    checkExtendedParity('doom1.wad: IDKFA cheat + save/load roundtrip', doom1Path, wadBytes, {
      cheat: 'IDKFA',
      seq: [FWD, FWD, FIRE, 0, 0, RIGHT, RIGHT, FWD],
      saveRoundtrip: true,
      postSeq: [FWD, LEFT, WPN5, 0, 0, FWD, 0, 0],
      expectCheat: true,
    });

    const bench = wasm.benchmarkPersistent(wadBytes, 120);
    console.log(
      `\n  BENCH DOOM Shareware E1M1 persistent Wasm: create=${bench.createMs.toFixed(1)}ms, ` +
      `step=${bench.avgMs.toFixed(2)} ms/frame (${bench.fps.toFixed(0)} FPS)` +
      (bench.interpAvgMs > 0
        ? `, render_interp=${bench.interpAvgMs.toFixed(2)} ms/frame (${bench.interpFps.toFixed(0)} FPS)`
        : '')
    );
  }

  const freedoomPath = findWad('freedoom1.wad');
  if (freedoomPath) {
    const wadBytes = readFileSync(freedoomPath);
    console.log(`\n--- Freedoom E1M1 Differential Parity (${freedoomPath}, ${(wadBytes.length / 1048576).toFixed(2)} MiB) ---`);
    verifyWadAudio(wadBytes, 'freedoom1.wad', 'midi');
    totalCases += freedoomCases.length;
    runSuite(freedoomCases, freedoomPath, wadBytes);
    checkExtendedParity('freedoom1.wad: warp E1M2 + walk 15 ticks', freedoomPath, wadBytes, {
      warpName: 'E1M2',
      warpCode: 12,
      seq: Array(15).fill(FWD),
      expectMap: 'E1M2',
    });
    checkExtendedParity('freedoom1.wad: warp E1M8 + walk 15 ticks', freedoomPath, wadBytes, {
      warpName: 'E1M8',
      warpCode: 18,
      seq: Array(15).fill(FWD),
      expectMap: 'E1M8',
    });
    checkExtendedParity('freedoom1.wad: IDKFA cheat + save/load roundtrip', freedoomPath, wadBytes, {
      cheat: 'IDKFA',
      seq: [FWD, FWD, FIRE, 0, 0, LEFT, LEFT, FWD],
      saveRoundtrip: true,
      postSeq: [FWD, RIGHT, WPN5, 0, 0, FWD, 0, 0],
      expectCheat: true,
    });

    const bench = wasm.benchmarkPersistent(wadBytes, 120);
    console.log(
      `\n  BENCH Freedoom E1M1 persistent Wasm: create=${bench.createMs.toFixed(1)}ms, ` +
      `step=${bench.avgMs.toFixed(2)} ms/frame (${bench.fps.toFixed(0)} FPS)` +
      (bench.interpAvgMs > 0
        ? `, render_interp=${bench.interpAvgMs.toFixed(2)} ms/frame (${bench.interpFps.toFixed(0)} FPS)`
        : '')
    );
  } else {
    console.log('\n  INFO  assets/freedoom1.wad not found yet; skipping Freedoom E1M1 suite.');
  }

  console.log(`\n=== blooddoom Native == Wasm (Batch + Persistent + FastInterp) Parity: ${passed}/${totalCases} ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
