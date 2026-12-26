export const FB_W = 320;
export const FB_H = 200;
export const FB_BYTES = FB_W * FB_H * 4;

export class BloodDoomWasm {
  constructor(instance) {
    this.e = instance.exports;
    if (typeof this.e.__wasm_call_ctors === 'function') {
      this.e.__wasm_call_ctors();
    }
    this.dec = new TextDecoder();
    this.rgbaPtr = this.e.blood_alloc(FB_BYTES, 16) >>> 0;
    this.statusCap = 8192;
    this.statusPtr = this.e.blood_alloc(this.statusCap, 16) >>> 0;
    this.wadPtr = 0;
    this.wadLen = 0;
  }

  static async load(url = './blooddoom.wasm') {
    const res = await fetch(url);
    const bytes = await res.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new BloodDoomWasm(instance);
  }

  setWadBytes(u8) {
    if (this.wadPtr) {
      this.e.blood_free(this.wadPtr, this.wadLen);
      this.wadPtr = 0;
      this.wadLen = 0;
    }
    if (u8 && u8.length > 0) {
      this.wadPtr = this.e.blood_alloc(u8.length, 16) >>> 0;
      this.wadLen = u8.length;
      new Uint8Array(this.e.memory.buffer, this.wadPtr, u8.length).set(u8);
    }
  }

  runSequence(inputs = []) {
    const inBytes = Uint8Array.from(inputs);
    const inPtr = inBytes.length ? (this.e.blood_alloc(inBytes.length, 16) >>> 0) : 0;
    try {
      if (inBytes.length) new Uint8Array(this.e.memory.buffer, inPtr, inBytes.length).set(inBytes);
      const n = Number(
        this.e.blooddoom_run_seq(
          this.wadPtr, this.wadLen,
          inPtr, inBytes.length,
          this.rgbaPtr, FB_BYTES,
          this.statusPtr, this.statusCap,
        ),
      );
      if (n < 0) throw new Error(`blooddoom_run_seq failed (${n})`);
      const status = JSON.parse(this.dec.decode(new Uint8Array(this.e.memory.buffer, this.statusPtr, n)));
      const pixels = new Uint8ClampedArray(this.e.memory.buffer, this.rgbaPtr, FB_BYTES);
      return { status, pixels };
    } finally {
      if (inPtr) this.e.blood_free(inPtr, inBytes.length);
    }
  }

  renderPose(px, py, angle) {
    const rc = Number(
      this.e.blooddoom_render_pose(this.wadPtr, this.wadLen, px, py, angle, this.rgbaPtr, FB_BYTES),
    );
    if (rc !== 0) throw new Error(`blooddoom_render_pose failed (${rc})`);
    return new Uint8ClampedArray(this.e.memory.buffer, this.rgbaPtr, FB_BYTES);
  }
}
