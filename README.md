<p align="center">
  <a href="https://ilyasakin.dev/blooddoom/">
    <img src="docs/assets/blooddoom-banner.png" alt="blooddoom — Pure Blood DOOM Engine" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://ilyasakin.dev/blooddoom/"><img src="https://img.shields.io/badge/Live%20Demo-ilyasakin.dev%2Fblooddoom-e5192e?style=for-the-badge" alt="Live Demo" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f172a?style=for-the-badge" alt="MIT License" /></a>
</p>

# blooddoom

A DOOM `.wad` engine written in pure [Blood](https://blood-lang.org) (`caps: []`, zero `unsafe`, **0 WebAssembly host imports**).

It compiles from a single codebase into a `532.1 KiB` (`133.2 KiB` Brotli) zero-import `.wasm` library for the browser and a `926.6 KiB` native ANSI terminal binary, producing bit-identical 320×200 RGBA framebuffers across native arm64 CLI, Wasm batch, and Wasm persistent execution.

> **Play in your browser (client-side, no server calls):** **[ilyasakin.dev/blooddoom](https://ilyasakin.dev/blooddoom/)**

---

## Quick Start

Requires [Blood](https://blood-lang.org) `v0.0.30`, Node.js 20+, and `wasm-ld`.

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood check --all-errors && blood lint && blood test
./scripts/build.sh

# Fetch open-source Freedoom Phase 1 (BSD-3-Clause) or DOOM Shareware v1.9
./scripts/fetch-freedoom.sh
./scripts/fetch-doom-shareware.sh

# Play interactively in your terminal (24-bit UTF-8 half-block ANSI)
./dist/blooddoom --play assets/freedoom1.wad

# Verify Native == Wasm deterministic framebuffer parity
node parity/run.mjs

# Run the browser frontend locally
cp assets/freedoom1.wad web/assets/freedoom1.wad
python3 -m http.server -d web 8080
```

<details>
<summary><strong>CLI flags, browser controls &amp; classic cheats</strong></summary>

### CLI Flags

```sh
# Play with explicit IWAD, PWAD overlay, and map warp
./dist/blooddoom --play -iwad assets/doom1.wad -file mod.wad -warp E1M3

# Run a deterministic input sequence and print JSON status + FNV-1a framebuffer hash
./dist/blooddoom --run-seq 1,1,1,64 assets/doom1.wad -warp E1M1

# Render a frame to PPM
./dist/blooddoom --dump-ppm frame.ppm assets/doom1.wad -warp E1M1 --ticks 10
```

### Browser Controls

| Input | Action |
| --- | --- |
| `W` / `S`, `A` / `D` | Move / strafe |
| Mouse / `←` `→` (`[` / `]` sensitivity) | Turn |
| `Shift` | Run |
| `Space` / `E` | Use (doors, switches, lifts) |
| Left Click / `Ctrl` | Fire |
| `1`–`7` / Mouse Wheel | Switch weapons |
| `Tab` (`+` / `-`) | Automap & zoom |
| `F6` / `F9` | Quicksave / Quickload (`localStorage`) |
| `N` / `M` / `U` | Toggle music / SFX / Uncapped render loop |

Drag and drop any compatible IWAD or PWAD `.wad` directly onto the browser window.

### Supported Cheats

`IDDQD`, `IDKFA`, `IDFA`, `IDCLIP` / `IDSPISPOPD`, `IDCLEVxy`, `IDDT`, `IDBEHOLDV` / `S` / `I` / `R` / `A` / `L`.

</details>

---

## Capabilities

| Area | Details |
| --- | --- |
| **Renderer & BSP** | `IWAD`/`PWAD` loader, 28-byte `NODES` BSP front-to-back traversal, 2-sided portal upper/lower/masked walls, `R_MakeSpans` horizontal visplane flats, `F_SKY1` parallax, vanilla `scalelight`/`zlight` + Fake Contrast + weapon `extralight`, `R_DrawFuzzColumn` Spectre fuzz, depth-sorted clipped sprites, animated flats/walls, `STBAR` HUD, `STCFN*` HUD messages, and `Tab` vector automap |
| **Episode 1 Gameplay** | Full `E1M1–E1M9` progression (teleports, `E1M8` tag-666 boss death, secret exit `E1M3 -> E1M9 -> E1M4`, doors, lifts, switches, shootable doors, damaging floors), Weapons 1–7 + Chainsaw, powerups (Radsuit, Partial Invisibility, Berserk, Light Amp, Computer Map, Invulnerability), monster AI (`painchance`, `MTF_AMBUSH`, `P_RecursiveSound`, infighting), JSON save/load, PWAD layering, and classic cheats |
| **Audio (Web)** | 140 Hz DMX `.MUS` and Standard MIDI WebAudio sequencer plus 43-ID spatial stereo `DS*` DMX 8-bit PCM sound effects decoded directly from the loaded `.wad` (with procedural fallback for the built-in demo IWAD) |
| **Frontends** | 4:3 CRT browser UI with deterministic 35 Hz simulation, sub-tic interpolated rendering, pointer-lock mouse look, and drag-and-drop `.wad` support; interactive 24-bit UTF-8 half-block ANSI terminal mode (`--play`) |

---

## Parity & Benchmarks

Measured with `blood 0.0.30 (#76630ce8)` on darwin arm64 (Apple Silicon) and Node `v24.24.0` via `node parity/run.mjs`.

- **Unit tests & lint:** `blood check --all-errors`, `blood lint` (`0` findings), `blood test` (`63/63` passed).
- **Differential parity (`node parity/run.mjs`):** `24/24` checks pass — verifies `WebAssembly.Module.imports(mod).length === 0`, bit-exact 320×200 RGBA FNV-1a framebuffer hashes across Native arm64 CLI, Wasm batch, Wasm persistent, and fast interpolated Wasm (`alpha=1.0, extra_yaw=0`), plus `.MUS`/MIDI/DMX audio decoding.

| WAD (`E1M1`) | WAD Load (`create`) | Full Tic + Render (`step`) | Interpolated Render (`render_interp`) |
| --- | ---: | ---: | ---: |
| `doom1.wad` (DOOM Shareware v1.9) | 3.7 ms | 0.49 ms/frame (2,050 FPS) | 0.17 ms/frame (5,880 FPS) |
| `freedoom1.wad` (Freedoom Phase 1) | 22.4 ms | 0.52 ms/frame (1,928 FPS) | 0.23 ms/frame (4,410 FPS) |

### Current Limitations

- Boots directly into `E1M1` (or `-warp <map>`); no title screen, main menu, skill selector UI, or intermission screens (`m_menu` / `wi_stuff`).
- No `.LMP` demo recording/playback and no multiplayer networking.
- Web `.MUS`/MIDI music uses WebAudio subtractive/FM-style voices rather than parsing the WAD's `GENMIDI` OPL2 patch bank; terminal `--play` mode is video-only.
- Collision uses circle + 3D Z-overlap checks rather than vanilla `BLOCKMAP`/`REJECT` tables or infinite-height actor blocking.

---

## Artifact Sizes

Built with `./scripts/build.sh` (`blood 0.0.30`, `wasm32-unknown-unknown` + native `arm64`):

| Artifact | Raw | `gzip -9` | `brotli -11` | Notes |
| --- | ---: | ---: | ---: | --- |
| `dist/blooddoom` | 948,870 B (926.6 KiB) | 413,362 B (403.7 KiB) | 320,947 B (313.4 KiB) | Native CLI binary (`arm64`) |
| `dist/blooddoom.wasm` | 544,920 B (532.1 KiB) | 183,655 B (179.4 KiB) | 136,418 B (133.2 KiB) | `0` host imports, `caps: []`, `0 unsafe` |

---

## Architecture

| Package | Path | Capabilities | Role |
| --- | --- | --- | --- |
| `blooddoom` | `core/` | `caps: []` | Pure-Blood WAD parser, BSP renderer, textures/sprites/HUD, automap, physics, weapons, AI, and JSON save/load (`0 unsafe`) |
| `blooddoom.wasm` | `wasm/` | `caps: []` | Zero-import WebAssembly ABI (`0` host imports, `0 unsafe`) |
| `blooddoom.cli` | `cli/` | `[.Stdio, .Env, .Fs, .Tty, .Clock, .Process]` (`ffi: Ffi {}`) | Native ANSI terminal player, parity runner, and PPM dumper |
| Web Frontend | `web/` | Browser Wasm + WebAudio | 4:3 CRT canvas, pointer-lock controls, `.MUS`/MIDI & spatial DMX audio |
| Parity Suite | `parity/` | Node.js | 3-way Native vs Wasm framebuffer & audio verification |
| Security Policy | [`SECURITY.md`](SECURITY.md) | — | Capability guarantees, Wasm sandbox boundary, vulnerability reporting |

---

## License

- **Engine, CLI, Wasm, Web Frontend, Parity Suite:** [MIT License](LICENSE) © 2026 İlyas Akın
- **Game Data (`.wad` files):** No `.wad` binaries are committed to this repository. Helper scripts fetch open-source **Freedoom Phase 1** (`freedoom1.wad`, BSD-3-Clause) or **DOOM Shareware v1.9** (`doom1.wad`, freely redistributable shareware), and the engine includes a small embedded demo IWAD for zero-asset startup.
