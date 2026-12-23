import { clamp } from '../core/rng.ts';
import { CAR, type CarPhysics } from '../vehicle/physics.ts';

export type Tune = 'count' | 'go' | 'gate' | 'drop' | 'coin' | 'win' | 'level' | 'fail';
/** Short melodies: pitch in Hz, start and length in s. */
const TUNES: Record<Tune, readonly (readonly [pitch: number, at: number, len: number])[]> = {
  count: [[440, 0, 0.16]],
  go: [[880, 0, 0.42]],
  gate: [[1175, 0, 0.12], [1568, 0.06, 0.2]],
  drop: [[784, 0, 0.14], [1047, 0.1, 0.3]],
  coin: [[1568, 0, 0.07], [2093, 0.06, 0.24]],
  win: [[523, 0, 0.16], [659, 0.12, 0.16], [784, 0.24, 0.16], [1047, 0.36, 0.5]],
  level: [[523, 0, 0.14], [784, 0.12, 0.14], [659, 0.24, 0.14], [1047, 0.36, 0.2], [1319, 0.52, 0.7]],
  fail: [[392, 0, 0.22], [311, 0.2, 0.45]],
};

/** All sound is made in code: engine, tyres, wind, city hum, bumps and horns. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engine: { load: AudioBufferSourceNode; coast: AudioBufferSourceNode; gLoad: GainNode; gCoast: GainNode; tone: BiquadFilterNode } | null = null;
  private skid!: GainNode;
  private skidTone!: BiquadFilterNode;
  private wind!: GainNode;
  private windTone!: BiquadFilterNode;
  private rumble!: GainNode;
  private hornGain!: GainNode;
  private noise!: AudioBuffer;
  muted = false;

  /** Browsers only allow sound after a click or key press. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const press = ctx.createDynamicsCompressor();
    press.threshold.value = -16;
    press.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(press);

    const n = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = n;
    const hiss = (type: BiquadFilterType, freq: number, q: number): [GainNode, BiquadFilterNode] => {
      const s = ctx.createBufferSource();
      s.buffer = n;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(f).connect(g).connect(this.master);
      s.start(0, Math.random() * 2);
      return [g, f];
    };
    [this.wind, this.windTone] = hiss('bandpass', 500, 0.5);
    [this.skid, this.skidTone] = hiss('bandpass', 950, 5);
    [this.rumble] = hiss('lowpass', 170, 0.4);
    const [hum] = hiss('lowpass', 260, 0.3);
    hum.gain.value = 0.05;

    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 900;
    tone.Q.value = 0.8;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    tone.connect(out).connect(this.master);
    const voice = (load: boolean): [AudioBufferSourceNode, GainNode] => {
      const s = ctx.createBufferSource();
      s.buffer = engineLoop(ctx, load);
      s.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(g).connect(tone);
      s.start();
      return [s, g];
    };
    const [load, gLoad] = voice(true);
    const [coast, gCoast] = voice(false);
    this.engine = { load, coast, gLoad, gCoast, tone };

    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    this.hornGain.connect(this.master);
    for (const f of [415, 523]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const l = ctx.createBiquadFilter();
      l.type = 'lowpass';
      l.frequency.value = 2200;
      o.connect(l).connect(this.hornGain);
      o.start();
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }
  pause(p: boolean): void {
    if (this.ctx) void (p ? this.ctx.suspend() : this.ctx.resume());
  }

  update(p: CarPhysics, horn: boolean, inside: boolean): void {
    const e = this.engine;
    if (!this.ctx || !e) return;
    const t = this.ctx.currentTime;
    const set = (a: AudioParam, v: number, k = 0.04): void => void a.setTargetAtTime(v, t, k);
    const r = p.rpm / CAR.redline;
    const rate = p.rpm / LOOP_RPM;
    set(e.load.playbackRate, rate, 0.025);
    set(e.coast.playbackRate, rate, 0.025);
    set(e.gLoad.gain, (0.12 + 0.88 * p.throttle) * (0.35 + 0.65 * r));
    set(e.gCoast.gain, (1 - 0.75 * p.throttle) * (0.3 + 0.35 * r));
    set(e.tone.frequency, (380 + 900 * r + 4200 * p.throttle * (0.25 + r)) * (inside ? 0.6 : 1));
    const v = p.speed;
    const s = p.slide;
    set(this.skid.gain, clamp(s * 0.75, 0, 0.6) * clamp(v / 6, 0, 1), 0.05);
    set(this.skidTone.frequency, 780 + 260 * clamp(v / 30, 0, 1) + 160 * s, 0.08);
    set(this.wind.gain, Math.pow(clamp(v / 60, 0, 1), 1.6) * 0.5);
    set(this.windTone.frequency, 350 + v * 14);
    set(this.rumble.gain, clamp(v / 35, 0, 1) * 0.5);
    set(this.hornGain.gain, horn ? 0.11 : 0, 0.012);
  }

  crash(speed: number): void {
    const k = clamp(speed / 14, 0.06, 1);
    this.burst(0.1 + 0.35 * k, 90 + 160 * k, 0.9 * k + 0.12, 'lowpass');
    if (speed > 2.5) this.burst(0.25 + 0.3 * k, 2600, 0.3 * k, 'bandpass');
    if (speed > 9) this.burst(0.8, 5200, 0.22 * k, 'highpass');
  }
  private burst(time: number, freq: number, gain: number, type: BiquadFilterType): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 2, time + 0.05);
  }

  /** A few bell-like notes for what happens in a job. */
  play(name: Tune): void {
    const { ctx } = this;
    if (!ctx) return;
    for (const [pitch, at, len] of TUNES[name])
      for (const [over, share] of [[1, 1], [2, 0.3], [3, 0.12]] as const) {
        const t = ctx.currentTime + at;
        const o = ctx.createOscillator();
        o.frequency.value = pitch * over;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.13 * share, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0004, t + len / (0.6 + 0.4 * over) + 0.06);
        o.connect(g).connect(this.master);
        o.start(t);
        o.stop(t + len + 0.1);
      }
  }

  /** Another driver's horn, quieter with distance and from the right side. */
  otherHorn(distance: number, pan: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = this.ctx.createGain();
    const p = this.ctx.createStereoPanner();
    p.pan.value = clamp(pan, -0.8, 0.8);
    const v = 0.09 / (1 + distance * 0.12);
    g.gain.setValueAtTime(0, t);
    for (const [a, b] of [[0, 0.16], [0.26, 0.62]] as const) {
      g.gain.setTargetAtTime(v, t + a, 0.01);
      g.gain.setTargetAtTime(0, t + b, 0.02);
    }
    g.connect(p).connect(this.master);
    const base = 330 + Math.random() * 110;
    for (const f of [base, base * 1.26]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(g);
      o.start(t);
      o.stop(t + 0.9);
    }
  }
}

const LOOP_RPM = 3000;

/** One second of a six-cylinder engine at 3000 rpm: a pulse for every firing, no two the same. */
function engineLoop(ctx: AudioContext, load: boolean): AudioBuffer {
  const sr = ctx.sampleRate;
  const fires = 150; // 3 per turn, 50 turns
  const N = sr;
  const b = ctx.createBuffer(1, N, sr);
  const d = b.getChannelData(0);
  const cyl = [1, 0.86, 0.95, 0.9, 1.02, 0.82];
  for (let i = 0; i < fires; i++) {
    const at = Math.round((i / fires) * N + (Math.random() - 0.5) * sr * 0.00012);
    const a = cyl[i % 6]! * (0.92 + Math.random() * 0.16);
    const len = Math.round(sr * 0.03);
    for (let k = 0; k < len; k++) {
      const t = k / sr;
      const bang = Math.exp(-t * 260) * Math.sin(2 * Math.PI * 150 * t) * 1.3;
      const pipe = Math.exp(-t * 120) * Math.sin(2 * Math.PI * 75 * t + 0.4) * 0.8;
      const ring = load ? Math.exp(-t * 330) * (Math.sin(2 * Math.PI * 610 * t) * 0.5 + Math.sin(2 * Math.PI * 1240 * t) * 0.28) : 0;
      const hiss = Math.exp(-t * 420) * (Math.random() * 2 - 1) * (load ? 0.4 : 0.14);
      const j = (((at + k) % N) + N) % N;
      d[j] = d[j]! + a * (bang + pipe + ring + hiss);
    }
  }
  let peak = 0;
  for (let i = 0; i < N; i++) {
    d[i] = Math.tanh(d[i]! * (load ? 1.1 : 0.7));
    peak = Math.max(peak, Math.abs(d[i]!));
  }
  for (let i = 0; i < N; i++) d[i] = d[i]! / peak;
  return b;
}
