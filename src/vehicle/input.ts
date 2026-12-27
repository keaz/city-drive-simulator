import { clamp } from '../core/rng.ts';
import type { Controls } from './physics.ts';

export type Action = 'camera' | 'reset' | 'pause' | 'night' | 'mute' | 'again' | 'next' | 'horn' | 'lights' | 'rewind';
const ACTIONS: Record<string, Action> = {
  KeyC: 'camera',
  KeyR: 'reset',
  Escape: 'pause',
  KeyP: 'pause',
  KeyN: 'night',
  KeyM: 'mute',
  Enter: 'again',
  KeyJ: 'next',
  KeyH: 'horn',
  KeyL: 'lights',
  KeyT: 'rewind',
  Backspace: 'rewind',
};

/** Arrow keys, WASD, gamepad or on-screen pads, all turned into smooth pedal and wheel values. */
export class Input {
  readonly controls: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private readonly down = new Set<string>();
  readonly touch = { left: false, right: false, gas: false, brake: false, hand: false, horn: false };
  private padButtons: boolean[] = [];
  lookBack = false;
  horn = false;
  onAction: (a: Action) => void = () => undefined;

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey) return;
      if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      const a = ACTIONS[e.code];
      if (a) this.onAction(a);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  private any(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  update(dt: number, speed: number): void {
    const c = this.controls;
    const t = this.touch;
    let gas = this.any('ArrowUp', 'KeyW') || t.gas ? 1 : 0;
    let brake = this.any('ArrowDown', 'KeyS') || t.brake ? 1 : 0;
    let steer = (this.any('ArrowLeft', 'KeyA') || t.left ? 1 : 0) - (this.any('ArrowRight', 'KeyD') || t.right ? 1 : 0);
    let hand = this.any('Space') || t.hand;
    this.lookBack = this.any('KeyB');
    this.horn = this.any('KeyH') || t.horn;
    let analog = false;
    const pad = navigator.getGamepads?.().find((g) => g?.connected);
    if (pad) {
      const b = (i: number): number => pad.buttons[i]?.value ?? 0;
      gas = Math.max(gas, b(7));
      brake = Math.max(brake, b(6));
      const x = pad.axes[0] ?? 0;
      if (Math.abs(x) > 0.08) {
        steer = -Math.sign(x) * Math.pow((Math.abs(x) - 0.08) / 0.92, 1.4);
        analog = true;
      }
      hand ||= b(0) > 0.5;
      this.lookBack ||= b(5) > 0.5;
      this.horn ||= b(10) > 0.5;
      const actions: Record<number, Action> = { 3: 'camera', 1: 'reset', 2: 'again', 4: 'next', 9: 'pause', 8: 'night', 10: 'horn', 11: 'lights', 14: 'rewind' };
      for (const [i, a] of Object.entries(actions)) {
        const on = b(Number(i)) > 0.5;
        if (on && !this.padButtons[Number(i)]) this.onAction(a);
        this.padButtons[Number(i)] = on;
      }
    }
    // Keys are on or off; hands and feet are not, so ease towards the target.
    const ease = (v: number, goal: number, up: number, off: number): number =>
      v + clamp(goal - v, -dt * off, dt * (goal > v ? up : off));
    c.throttle = ease(c.throttle, gas, 5, 9);
    c.brake = ease(c.brake, brake, 5.5, 10);
    const rate = analog ? 9 : 3.6 / (1 + speed / 45);
    const back = steer === 0 || Math.sign(steer) !== Math.sign(c.steer) ? 6.5 : rate;
    c.steer += clamp(steer - c.steer, -dt * (steer < c.steer ? (c.steer > 0 ? back : rate) : rate), dt * (steer > c.steer ? (c.steer < 0 ? back : rate) : rate));
    c.handbrake = hand;
  }
}
