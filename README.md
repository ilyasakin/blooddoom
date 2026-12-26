# blooddoom

**"Can it run DOOM?"** — A DOOM `.wad` engine written from scratch in **pure Blood (`caps: []`, zero `unsafe`)**, compiling from a single codebase to:

- **Native Terminal** (UTF-8 truecolor half-block renderer + PPM dump)
- **Browser WebAssembly** (`dist/blooddoom.wasm`, zero imports, drag-and-drop any `.wad` file)
- **Deterministic Native == Wasm** bit-identical 320×200 RGBA software framebuffer

## Quickstart

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood check && blood test
./scripts/build.sh

# Render a live truecolor ANSI half-block frame in your terminal
./dist/blooddoom --demo-ansi

# Verify Native == Wasm bit-exact framebuffer parity
node parity/run.mjs

# Play in browser (serve web/ locally)
python3 -m http.server -d web 8080
```
