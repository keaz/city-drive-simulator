import { shared } from '../core/light.ts';
import { clamp } from '../core/rng.ts';
import type { CarPhysics } from '../vehicle/physics.ts';
import { type Vehicle, VEHICLES } from '../vehicle/vehicles.ts';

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

/** Pitch of a siren at a time, Hz: a fast wail, two tones in turn, or a slow, deep howl. */
type Siren = NonNullable<Vehicle['siren']>['sound'];
export function sirenPitch(kind: Siren, time: number): number {
  if (kind === 'ambulance') return time % 1.1 < 0.55 ? 440 : 587;
  const [low, high, up, down] = kind === 'police' ? ([620, 1420, 1.3, 2.1] as const) : ([330, 860, 2.4, 3.2] as const);
  const t = time % (up + down);
  const k = t < up ? Math.sin((t / up) * (Math.PI / 2)) : Math.pow(1 - (t - up) / down, 1.4);
  return low * Math.pow(high / low, k);
}

/** All sound is made in code: engine, tyres, wind, city hum, bumps, horns and sirens. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engine: { load: AudioBufferSourceNode; coast: AudioBufferSourceNode; gLoad: GainNode; gCoast: GainNode; tone: BiquadFilterNode } | null = null;
  private vehicle: Vehicle = VEHICLES[0]!;
  private tone!: BiquadFilterNode;
  private horns: OscillatorNode[] = [];
  private siren!: { osc: OscillatorNode; gain: GainNode };
  private turbo!: { osc: OscillatorNode; gain: GainNode };
  private beep!: GainNode;
  /** It has been driving since the last stop, so its air brakes hiss at the next one. */
  private rolled = false;
  /** The throttle a moment ago, and when the exhaust last crackled. */
  private gas = 0;
  private popped = 0;
  private skid!: GainNode;
  private skidTone!: BiquadFilterNode;
  private wind!: GainNode;
  private windTone!: BiquadFilterNode;
  private rumble!: GainNode;
  private rain!: GainNode;
  private spray!: GainNode;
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
    [this.rain] = hiss('bandpass', 2400, 0.35);
    [this.spray] = hiss('highpass', 3200, 0.4);
    const [hum] = hiss('lowpass', 260, 0.3);
    hum.gain.value = 0.05;

    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 900;
    this.tone.Q.value = 0.8;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    this.tone.connect(out).connect(this.master);

    /** A steady tone through a filter, silent until its gain goes up. */
    const steady = (type: OscillatorType, freq: number, filter: BiquadFilterType, at: number, to: AudioNode): OscillatorNode => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const f = ctx.createBiquadFilter();
      f.type = filter;
      f.frequency.value = at;
      o.connect(f).connect(to);
      o.start();
      return o;
    };
    const silent = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.master);
      return g;
    };
    this.hornGain = silent();
    this.horns = [415, 523].map((f) => steady('sawtooth', f, 'lowpass', 2200, this.hornGain));
    const [siren, turbo] = [silent(), silent()];
    this.siren = { gain: siren, osc: steady('sawtooth', 600, 'lowpass', 2600, siren) };
    this.turbo = { gain: turbo, osc: steady('sine', 3000, 'lowpass', 12000, turbo) };
    this.beep = silent();
    steady('square', 1180, 'lowpass', 2400, this.beep);
    this.fit(this.vehicle);
  }

  /** Engine, horn and siren of another vehicle. */
  fit(v: Vehicle): void {
    this.vehicle = v;
    const { ctx } = this;
    if (!ctx) return;
    this.engine?.load.stop();
    this.engine?.coast.stop();
    const voice = (load: boolean): [AudioBufferSourceNode, GainNode] => {
      const s = ctx.createBufferSource();
      s.buffer = v.voice.diesel >= 0.5 ? dieselLoop(ctx, load, v.voice.diesel) : engineLoop(ctx, load);
      s.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0;
      s.connect(g).connect(this.tone);
      s.start();
      return [s, g];
    };
    const [load, gLoad] = voice(true);
    const [coast, gCoast] = voice(false);
    this.engine = { load, coast, gLoad, gCoast, tone: this.tone };
    this.horns.forEach((o, i) => (o.frequency.value = v.voice.horn[i]!));
    this.rolled = false;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }
  pause(p: boolean): void {
    if (this.ctx) void (p ? this.ctx.suspend() : this.ctx.resume());
  }

  update(p: CarPhysics, on: { horn: boolean; siren: boolean; inside: boolean }): void {
    const e = this.engine;
    if (!this.ctx || !e) return;
    const t = this.ctx.currentTime;
    const set = (a: AudioParam, v: number, k = 0.04): void => void a.setTargetAtTime(v, t, k);
    const { voice, siren } = this.vehicle;
    const r = p.rpm / p.spec.redline;
    const diesel = voice.diesel >= 0.5 ? voice.diesel : 0;
    const rate = r * (diesel ? 1 + 2 * voice.pitch : 2.467 * voice.pitch);
    set(e.load.playbackRate, rate, 0.025);
    set(e.coast.playbackRate, rate, 0.025);
    set(e.gLoad.gain, (0.12 + 0.88 * p.throttle) * (0.35 + 0.65 * r));
    set(e.gCoast.gain, (1 - 0.75 * p.throttle) * (0.3 + 0.35 * r + 0.25 * diesel));
    set(e.tone.frequency, (diesel ? 1100 + 700 * r + 2300 * p.throttle : 380 + 900 * r + 4200 * p.throttle * (0.25 + r)) * (on.inside ? 0.6 : 1));
    set(this.turbo.osc.frequency, 1800 + 4600 * r * (0.5 + 0.5 * p.throttle), 0.25);
    set(this.turbo.gain.gain, 0.012 * diesel * p.throttle * r, 0.2);
    // Petrol engines crackle in the exhaust when the driver lifts off at high revs.
    if (!diesel && this.gas > 0.6 && p.throttle < 0.25 && r > 0.55 && t - this.popped > 1.2) {
      this.popped = t;
      const n = 3 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) setTimeout(() => this.burst(0.05 + Math.random() * 0.04, 900 + Math.random() * 1300, (0.1 + Math.random() * 0.12) * (on.inside ? 0.5 : 1), 'bandpass'), 60 + i * 70 + Math.random() * 60);
    }
    this.gas += (p.throttle - this.gas) * 0.2;
    const v = p.speed;
    // Heavy vehicles: the brakes let off their air at a stop, and a beeper warns when they back up.
    const heavy = p.spec.mass > 4000;
    if (v > 4) this.rolled = true;
    else if (v < 0.15 && this.rolled) {
      this.rolled = false;
      if (heavy) this.burst(0.5, 3600, 0.16, 'highpass');
    }
    set(this.beep.gain, heavy && p.gear < 0 && v > 0.1 && t % 1 < 0.5 ? 0.02 : 0, 0.008);
    if (siren && on.siren) set(this.siren.osc.frequency, sirenPitch(siren.sound, t), 0.012);
    set(this.siren.gain.gain, siren && on.siren ? 0.09 : 0, 0.05);
    const s = p.slide;
    set(this.skid.gain, clamp(s * 0.75, 0, 0.6) * clamp(v / 6, 0, 1), 0.05);
    set(this.skidTone.frequency, 780 + 260 * clamp(v / 30, 0, 1) + 160 * s, 0.08);
    set(this.wind.gain, Math.pow(clamp(v / 55, 0, 1), 1.5) * (on.inside ? 0.45 : 0.75));
    set(this.windTone.frequency, 350 + v * 16);
    set(this.rumble.gain, clamp(v / 35, 0, 1) * 0.5);
    // Rain on the roof, and water thrown up by the tyres.
    set(this.rain.gain, shared.uRain.value * (on.inside ? 0.13 : 0.085), 0.4);
    set(this.spray.gain, shared.uWet.value * clamp(v / 32, 0, 1) * (on.inside ? 0.03 : 0.07), 0.1);
    set(this.hornGain.gain, on.horn ? 0.11 : 0, 0.012);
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

/** Adds up the sounds of all firings to one second that can be played in a loop. */
function loop(ctx: AudioContext, fires: number, len: number, hard: number, pulse: (t: number, i: number) => number): AudioBuffer {
  const sr = ctx.sampleRate;
  const b = ctx.createBuffer(1, sr, sr);
  const d = b.getChannelData(0);
  const cyl = [1, 0.86, 0.95, 0.9, 1.02, 0.82];
  for (let i = 0; i < fires; i++) {
    const at = Math.round((i / fires) * sr + (Math.random() - 0.5) * sr * 0.00012);
    const a = cyl[i % 6]! * (0.92 + Math.random() * 0.16);
    for (let k = 0; k < sr * len; k++) {
      const j = (((at + k) % sr) + sr) % sr;
      d[j] = d[j]! + a * pulse(k / sr, i);
    }
  }
  let peak = 0;
  for (let i = 0; i < sr; i++) {
    d[i] = Math.tanh(d[i]! * hard);
    peak = Math.max(peak, Math.abs(d[i]!));
  }
  for (let i = 0; i < sr; i++) d[i] = d[i]! / peak;
  return b;
}
const wave = (t: number, freq: number, fade: number, turn = 0): number => Math.exp(-t * fade) * Math.sin(2 * Math.PI * freq * t + turn);

/** One second of a six-cylinder engine at 3000 rpm: a pulse for every firing, no two the same. */
function engineLoop(ctx: AudioContext, load: boolean): AudioBuffer {
  return loop(ctx, 150, 0.03, load ? 1.1 : 0.7, (t) => {
    const ring = load ? wave(t, 610, 330) * 0.5 + wave(t, 1240, 330) * 0.28 : 0;
    const hiss = Math.exp(-t * 420) * (Math.random() * 2 - 1) * (load ? 0.4 : 0.14);
    return wave(t, 150, 260) * 1.3 + wave(t, 75, 120, 0.4) * 0.8 + ring + hiss;
  });
}

/** The same for a diesel at 1300 rpm: deeper, and every firing knocks, each one a bit differently. */
function dieselLoop(ctx: AudioContext, load: boolean, rattle: number): AudioBuffer {
  const knocks = Array.from({ length: 65 }, () => rattle * (0.35 + Math.random() * 0.65));
  return loop(ctx, 65, 0.06, load ? 1.2 : 0.9, (t, i) => {
    const knock = (wave(t, 1900, 700) * 0.55 + wave(t, 3300, 1000) * 0.4) * knocks[i]!;
    const hiss = Math.exp(-t * 170) * (Math.random() * 2 - 1) * (load ? 0.3 : 0.1);
    return wave(t, 78, 85) * 1.2 + wave(t, 39, 50, 0.5) * 0.7 + (load ? wave(t, 310, 190) * 0.45 : 0) + knock + hiss;
  });
}
