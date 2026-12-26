export const FB_W = 320;
export const FB_H = 200;
export const FB_BYTES = FB_W * FB_H * 4;

export const INPUT = Object.freeze({
  FORWARD: 1,
  BACK: 2,
  TURN_LEFT: 4,
  TURN_RIGHT: 8,
  STRAFE_LEFT: 16,
  STRAFE_RIGHT: 32,
  USE: 64,
  FIRE: 128,
  RUN: 256,
  WEAPON_1: 512,
  WEAPON_2: 1024,
  WEAPON_3: 2048,
  WEAPON_4: 4096,
});

export const SFX = Object.freeze({
  PISTOL: 1,
  SHOTGUN: 2,
  PUNCH: 4,
  DOOR_OPEN: 8,
  DOOR_CLOSE: 16,
  LIFT: 32,
  SWITCH: 64,
  PICKUP: 128,
  MONSTER_SIGHT: 256,
  MONSTER_PAIN: 512,
  MONSTER_DEATH: 1024,
  FIREBALL: 2048,
  PLAYER_PAIN: 4096,
  BARREL_EXPLODE: 8192,
});

export const KEY = Object.freeze({
  BLUE: 1,
  YELLOW: 2,
  RED: 4,
});

const STATUS_CAP = 16384;

export class BloodDoomWasm {
  constructor(instance) {
    this.e = instance.exports;
    if (typeof this.e.__wasm_call_ctors === 'function') {
      this.e.__wasm_call_ctors();
    }
    this.dec = new TextDecoder();
    this.rgbaPtr = this.e.blood_alloc(FB_BYTES, 16) >>> 0;
    this.statusPtr = this.e.blood_alloc(STATUS_CAP, 16) >>> 0;
    this.handle = 0n;
  }

  static async load(url = './blooddoom.wasm') {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
    }
    const bytes = await res.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new BloodDoomWasm(instance);
  }

  _readFrame(statusLen) {
    if (statusLen < 0) {
      throw new Error(`blooddoom wasm error (${statusLen})`);
    }
    const mem = this.e.memory.buffer;
    const statusJson = this.dec.decode(new Uint8Array(mem, this.statusPtr, statusLen));
    const status = JSON.parse(statusJson);
    const hashMatch = statusJson.match(/"frame_hash":(\d+)/);
    status.frame_hash_exact = hashMatch ? BigInt(hashMatch[1]) : 0n;
    const pixels = new Uint8ClampedArray(mem, this.rgbaPtr, FB_BYTES);
    return { status, statusJson, pixels };
  }

  /**
   * Parses `wadBytes` (or built-in demo IWAD when null/empty) ONCE and retains
   * a persistent Engine handle on the Wasm heap. Returns initial tick-0 frame.
   */
  create(wadBytes = null) {
    this.destroy();
    let wadPtr = 0;
    let wadLen = 0;
    if (wadBytes && wadBytes.length > 0) {
      wadLen = wadBytes.length;
      wadPtr = this.e.blood_alloc(wadLen, 16) >>> 0;
      if (wadPtr === 0) throw new Error('Wasm allocation failed for WAD bytes');
      new Uint8Array(this.e.memory.buffer, wadPtr, wadLen).set(wadBytes);
    }
    try {
      const h = this.e.blooddoom_create(wadPtr, wadLen);
      if (h === 0n) {
        throw new Error('blooddoom_create failed (invalid or unsupported WAD)');
      }
      this.handle = h;
    } finally {
      if (wadPtr !== 0) {
        this.e.blood_free(wadPtr, wadLen);
      }
    }
    return this.snapshot();
  }

  /** Returns the current framebuffer + status without advancing a tick. */
  snapshot() {
    if (this.handle === 0n) throw new Error('No active blooddoom engine handle');
    const n = Number(
      this.e.blooddoom_snapshot(
        this.handle,
        this.rgbaPtr, FB_BYTES,
        this.statusPtr, STATUS_CAP,
      ),
    );
    return this._readFrame(n);
  }

  /** Advances the persistent Engine by 1 deterministic tick and returns RGBA + status. */
  step(inputMask = 0, turnMrad = 0) {
    if (this.handle === 0n) throw new Error('No active blooddoom engine handle');
    const n = Number(
      this.e.blooddoom_step(
        this.handle,
        inputMask >>> 0,
        turnMrad | 0,
        this.rgbaPtr, FB_BYTES,
        this.statusPtr, STATUS_CAP,
      ),
    );
    return this._readFrame(n);
  }

  /** Releases the persistent Engine handle on the Wasm heap. */
  destroy() {
    if (this.handle !== 0n) {
      this.e.blooddoom_destroy(this.handle);
      this.handle = 0n;
    }
  }

  /** Deterministic batch sequence runner (useful for parity checks & replays). */
  runSequence(inputs = [], wadBytes = null) {
    let wadPtr = 0;
    let wadLen = 0;
    if (wadBytes && wadBytes.length > 0) {
      wadLen = wadBytes.length;
      wadPtr = this.e.blood_alloc(wadLen, 16) >>> 0;
      new Uint8Array(this.e.memory.buffer, wadPtr, wadLen).set(wadBytes);
    }
    const inU32 = Uint32Array.from(inputs);
    const inBytes = inU32.byteLength;
    const inPtr = inBytes ? (this.e.blood_alloc(inBytes, 16) >>> 0) : 0;
    try {
      if (inBytes) {
        new Uint32Array(this.e.memory.buffer, inPtr, inU32.length).set(inU32);
      }
      const n = Number(
        this.e.blooddoom_run_seq_ex(
          wadPtr, wadLen,
          inPtr, inU32.length,
          this.rgbaPtr, FB_BYTES,
          this.statusPtr, STATUS_CAP,
        ),
      );
      return this._readFrame(n);
    } finally {
      if (inPtr) this.e.blood_free(inPtr, inBytes);
      if (wadPtr) this.e.blood_free(wadPtr, wadLen);
    }
  }
}

/**
 * Procedural WebAudio retro DOOM sound synthesizer.
 * Zero external audio assets; unlocked on first user gesture.
 */
export class DoomAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuf = null;
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);

      const len = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      let seed = 0x12345678;
      for (let i = 0; i < len; i++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        data[i] = ((seed >>> 0) / 0xffffffff) * 2 - 1;
      }
      this.noiseBuf = buf;
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.01);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  _tone(type, f0, f1, dur, gainPeak = 0.25, delay = 0) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f0), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gainPeak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _noise(dur, filterType, f0, f1, gainPeak = 0.35, q = 1.0, delay = 0) {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filt = this.ctx.createBiquadFilter();
    filt.type = filterType;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(Math.max(40, f0), t);
    filt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gainPeak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  playMask(mask) {
    if (!mask || this.muted || !this.ctx || this.ctx.state !== 'running') return;

    if (mask & SFX.PISTOL) {
      this._noise(0.11, 'bandpass', 1800, 420, 0.45, 0.8);
      this._tone('square', 360, 75, 0.09, 0.22);
    }
    if (mask & SFX.SHOTGUN) {
      this._noise(0.24, 'lowpass', 1600, 220, 0.6, 0.7);
      this._tone('triangle', 145, 36, 0.22, 0.4);
      this._noise(0.06, 'bandpass', 2400, 900, 0.16, 2.0, 0.28);
    }
    if (mask & SFX.PUNCH) {
      this._tone('triangle', 150, 42, 0.09, 0.35);
      this._noise(0.06, 'lowpass', 500, 120, 0.25);
    }
    if (mask & SFX.DOOR_OPEN) {
      this._tone('sawtooth', 72, 128, 0.3, 0.16);
      this._noise(0.28, 'bandpass', 300, 520, 0.14, 1.8);
    }
    if (mask & SFX.DOOR_CLOSE) {
      this._tone('sawtooth', 120, 52, 0.26, 0.18);
      this._noise(0.12, 'lowpass', 360, 90, 0.22, 1.0, 0.18);
    }
    if (mask & SFX.LIFT) {
      this._tone('triangle', 64, 96, 0.18, 0.18);
      this._tone('triangle', 96, 62, 0.18, 0.16, 0.18);
    }
    if (mask & SFX.SWITCH) {
      this._tone('square', 640, 220, 0.06, 0.22);
      this._noise(0.04, 'highpass', 1600, 2600, 0.14);
    }
    if (mask & SFX.PICKUP) {
      this._tone('square', 523.25, 523.25, 0.055, 0.16, 0);
      this._tone('square', 659.25, 659.25, 0.055, 0.16, 0.055);
      this._tone('square', 783.99, 1046.5, 0.09, 0.18, 0.11);
    }
    if (mask & SFX.MONSTER_SIGHT) {
      this._tone('sawtooth', 105, 168, 0.12, 0.22);
      this._tone('sawtooth', 168, 76, 0.18, 0.2, 0.11);
    }
    if (mask & SFX.MONSTER_PAIN) {
      this._tone('sawtooth', 240, 115, 0.13, 0.22);
    }
    if (mask & SFX.MONSTER_DEATH) {
      this._tone('sawtooth', 185, 44, 0.36, 0.26);
      this._noise(0.24, 'bandpass', 600, 160, 0.18, 1.2, 0.06);
    }
    if (mask & SFX.FIREBALL) {
      this._noise(0.22, 'bandpass', 1400, 280, 0.32, 1.5);
      this._tone('sine', 340, 130, 0.18, 0.18);
    }
    if (mask & SFX.PLAYER_PAIN) {
      this._tone('sawtooth', 210, 88, 0.17, 0.3);
      this._noise(0.11, 'lowpass', 700, 180, 0.25);
    }
    if (mask & SFX.BARREL_EXPLODE) {
      this._noise(0.52, 'lowpass', 1100, 95, 0.72, 0.6);
      this._tone('triangle', 110, 24, 0.45, 0.5);
    }
  }
}
