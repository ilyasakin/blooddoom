# Security Policy

## Scope & Architecture

`blooddoom` compiles its entire DOOM `.wad` engine — `IWAD`/`PWAD` parser, `NODES` BSP traversal, software rasterizer, texture/sprite/HUD decoders, automap, gameplay simulation, AI, and JSON save/load codec (`core/` and `wasm/`) — in pure Blood with:

- **`caps: []` (Zero Capabilities):** Compile-time verified zero host syscalls in `core/` and `wasm/`. The engine has no network, filesystem, process, clock, or environment capabilities.
- **Zero `unsafe`:** No `unsafe` blocks and no `std.Unsafe` usage anywhere in `core/` or `wasm/`.
- **Zero-Import WebAssembly:** `blooddoom.wasm` compiles with `WebAssembly.Module.imports(mod).length === 0` — it cannot reach browser DOM, `fetch`, `fs`, or any host API.
- **Deterministic Output:** Identical `.wad` and input sequences produce bit-identical 320×200 RGBA framebuffer hashes across native CLI and WebAssembly builds, with no host RNG or clock leakage in core simulation.
- **Scoped Native CLI Host (`cli/`):** The terminal binary requests only `[.Stdio, .Env, .Fs, .Tty, .Clock, .Process]` (plus `ffi: Ffi {}` for raw TTY file descriptors) to read user-specified `.wad` files and drive interactive terminal I/O.

> **Pre-alpha notice:** Blood (`blood-lang.org`) is an early pre-alpha compiler whose ownership checker and toolchain are still evolving. Review upstream [Blood security notes](https://github.com/anomalyco/blood/blob/dev/.github/SECURITY.md).

## Reporting a Vulnerability

If you discover a memory-safety issue, parser crash on malformed `.wad` inputs, sandbox boundary issue, or other security vulnerability:

1. **Preferred:** Open a private report via GitHub Security Advisories on [`ilyasakin/blooddoom`](https://github.com/ilyasakin/blooddoom/security/advisories/new).
2. **Email:** Send details and a minimal reproduction to `me@ilyasakin.dev`.
