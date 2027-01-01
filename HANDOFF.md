# Swarm Handoff — `blooddoom`

> Origin conversation: [Setup & Architecture](conversation://9423bd7b-0892-445e-b9a5-713c9d5ed4e3)
> Commit email requirement: `git config user.email` is already set to `ashnwor@gmail.com` in this repo — preserve it on all commits.

## Goal
Build **`blooddoom`**: the Blood programming language's **"Can it run DOOM?"** showcase — a **pure Blood (`caps: []`, zero `unsafe`) DOOM `.wad` engine** (supporting real **Freedoom `freedoom1.wad`** and classic `doom1.wad`!) running from a single codebase in:
1. **Browser WebAssembly** (60 FPS playable Canvas + WebAudio + drag-and-drop `.wad`),
2. **Native Terminal** (interactive 60 FPS UTF-8 truecolor half-block ANSI),
3. **Native Desktop (optional `pkg/ui` Metal window)**,
with **bit-identical deterministic `Native == Wasm` framebuffer parity**.

## Environment & Blood v0.0.30 Ground Truth
- Blood `0.0.30` is installed at `/Users/ilyasakin/.blood/bin/blood`.
- **Mandatory reading before writing Blood code:**
  - `/Users/ilyasakin/.blood/toolchains/v0.0.30/share/skill/SKILL.md`
  - `blood guide language`, `blood guide effects`, `blood guide std`, `blood guide ffi`
- Key Blood v0.0.30 rules:
  - `self` is a reserved keyword — name receivers `w: WadFile`, `fb: Framebuffer`, `eng: Engine`.
  - Keep `core/package.blood` strictly `caps: []` with zero `std.Unsafe`.
  - Keep math deterministic (`core/src/math.blood`) so Native arm64 and wasm32 produce **identical framebuffer hashes**.
  - Wasm linking uses `BLOOD_WASM_LD="$PWD/scripts/wasm-ld"`.

## Verification Gate (Run Before Every Land)
```sh
export PATH="$HOME/.blood/bin:$PATH"
blood check && blood test && blood lint
./scripts/build.sh
node parity/run.mjs   # Verifies Native == Wasm bit-exact 320x200 RGBA framebuffer hashes
```

## Current Baseline
- Real `IWAD`/`PWAD` binary parser (`THINGS`, `LINEDEFS`, `SIDEDEFS`, `VERTEXES`, `SEGS`, `SSECTORS`, `SECTORS`, `PLAYPAL`) + embedded copyright-free mini-IWAD (`E1M1`).
- 320×200 RGBA software framebuffer + 2.5D wall projection + sliding collision + UTF-8 truecolor ANSI half-block renderer + PPM dumper.
- Dual build (`dist/blooddoom` native + `dist/blooddoom.wasm` zero-import Wasm) + `web/index.html` playable canvas.
- `node parity/run.mjs`: **6/6** deterministic sequences pass `Native == Wasm` byte-exact hash equality!

## Suggested Swarm Workstreams (Clean File Boundaries)
1. **WAD Textures, Flats, Patches, Sprites & Colormaps (`core/src/textures.blood`, `wad.blood`):**
   - Decode `PNAMES`, `TEXTURE1`/`TEXTURE2`, DOOM column-post patches (`Patch`), `F_START..F_END` 64×64 flats, `S_START..S_END` sprites, `COLORMAP` light diminishing tables, and `NODES` BSP tree (`28B` per node).
2. **True DOOM BSP + Textured Walls + Visplane Floors/Ceilings + Sprites (`core/src/renderer.blood`, `bsp.blood`):**
   - Replace v0.1 ray-per-column linedef scan with true front-to-back DOOM BSP traversal (`NODES`/`SSECTORS`/`SEGS`), 2-sided portal upper/lower walls with clipping arrays, texture-mapped walls + `COLORMAP` shading, visplane floor/ceiling flats + `F_SKY1` sky parallax, and depth-sorted `THINGS` sprites + weapon overlay + real status bar (`STBAR`).
3. **DOOM Gameplay, Physics, Sector Specials, Doors/Lifts & Combat (`core/src/game.blood`, `ai.blood`, `weapons.blood`):**
   - Subsector floor height lookup + step-up/drop-off physics, `USE` key opening doors/lifts/switches (`LINEDEF.special` & `tag`), hitscan pistol/shotgun + projectile fireballs, basic Imp/ZombieMan AI + damage/health/ammo/keycards/exit switch (`E1M1 -> E1M2`).
4. **Terminal Interactive Loop & Browser Persistent Wasm Engine (`cli/`, `wasm/`, `web/`):**
   - Persistent Wasm engine instance (so 4MB+ `freedoom1.wad` parses ONCE on drop and runs at solid 60 FPS with zero per-frame WAD re-parsing!), pointer-lock mouse look, WebAudio sound synth/DMX PCM playback, and interactive raw-mode terminal loop in `cli/`.
5. **Freedoom Integration & Parity Suite (`parity/`):**
   - Download/test against open-source **Freedoom Phase 1 (`freedoom1.wad`, BSD-3-Clause)** `E1M1`, verify real BSP traversal, textured frame hashes, Native == Wasm exact parity, and zero `blood lint` warnings.

## Ready-to-Paste `/swarm` Prompt
> Read `HANDOFF.md` and `/Users/ilyasakin/.blood/toolchains/v0.0.30/share/skill/SKILL.md`. Coordinate a swarm to turn `blooddoom` into a real, playable pure-Blood (`caps: []`, zero `unsafe`) DOOM engine capable of loading and playing open-source Freedoom (`freedoom1.wad`) E1M1 with real DOOM BSP traversal, textured walls/flats/sprites, doors/lifts, weapons & enemy AI, interactive terminal ANSI mode, and a smooth 60 FPS browser Wasm frontend with persistent state — keeping 100% Native == Wasm deterministic framebuffer parity and `git config user.email` as `ashnwor@gmail.com`.
