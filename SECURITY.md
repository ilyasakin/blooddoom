# Security Policy

## Scope & Architecture

`blooddoom` builds its core DOOM engine (`core/`) and WebAssembly target (`wasm/`) in pure Blood with `caps: []` (compile-time proven zero host syscalls) and zero `unsafe` blocks. The native CLI host (`cli/`) requests only the minimal capabilities required for terminal I/O and reading a local `.wad` file.

> **Pre-alpha notice:** Blood (`blood-lang.org`) is an early pre-alpha compiler whose ownership checker and toolchain are still evolving. Treat builds accordingly and review upstream [Blood security notes](https://github.com/anomalyco/blood/blob/dev/.github/SECURITY.md).

## Reporting a Vulnerability

If you discover a memory-safety issue, parser crash on malformed `.wad` inputs, sandbox boundary issue, or other security vulnerability:

1. **Preferred:** Open a private report via GitHub Security Advisories on [`ilyasakin/blooddoom`](https://github.com/ilyasakin/blooddoom/security/advisories/new).
2. **Email:** Send details and a minimal reproduction to `ashnwor@gmail.com`.

Please avoid opening public issues for unpatched security vulnerabilities. We aim to acknowledge reports within 72 hours.
