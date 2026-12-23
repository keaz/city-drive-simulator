import type { Tune } from '../vehicle/physics.ts';
import type { Job } from './plan.ts';
import type { Result } from './run.ts';

/** Stars needed for each level. */
export const LEVELS = [0, 5, 10, 16, 22, 29, 36, 43, 54, 68] as const;

export type Part = 'engine' | 'tyres' | 'brakes';
/** What each step costs. */
export const PARTS: Record<Part, { name: string; text: string; prices: readonly [number, number, number] }> = {
  engine: { name: 'Engine', text: 'Pulls harder', prices: [400, 900, 1600] },
  tyres: { name: 'Tyres', text: 'Grip better in corners', prices: [300, 700, 1300] },
  brakes: { name: 'Brakes', text: 'Stop sooner', prices: [250, 600, 1100] },
};

export interface Best {
  stars: number;
  /** Seconds, or points for a drift run. */
  best: number;
}
export interface Reward {
  coins: number;
  /** New stars compared with the best try so far. */
  stars: number;
  record: boolean;
  /** The level reached, when it is a new one. */
  level: number | null;
}
interface Saved {
  coins: number;
  jobs: Record<string, Best>;
  own: string[];
  wheels: string;
  parts: Record<Part, number>;
}
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

const KEY = 'city-drive-progress';
const whole = (v: unknown, most: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(most, Math.max(0, Math.floor(v))) : 0);

/** Everything the player has reached. Saved after every change. */
export class Progress {
  private readonly store: Store | null;
  private readonly data: Saved = { coins: 0, jobs: {}, own: [], wheels: 'stock', parts: { engine: 0, tyres: 0, brakes: 0 } };
  onChange: () => void = () => undefined;

  constructor(store: Store | null) {
    this.store = store;
    // Whatever is stored may be old, cut off or edited: take only what makes sense.
    try {
      const v = JSON.parse(store?.getItem(KEY) ?? '{}') as Partial<Saved> | null;
      if (!v || typeof v !== 'object') return;
      const d = this.data;
      d.coins = whole(v.coins, 1e9);
      for (const [id, b] of Object.entries(v.jobs ?? {}))
        if (b && typeof b.best === 'number' && Number.isFinite(b.best)) d.jobs[id] = { stars: whole(b.stars, 3), best: b.best };
      if (Array.isArray(v.own)) d.own = v.own.filter((o) => typeof o === 'string');
      if (typeof v.wheels === 'string') d.wheels = v.wheels;
      for (const p of Object.keys(d.parts) as Part[]) d.parts[p] = whole(v.parts?.[p], 3);
    } catch {
      // A new game.
    }
  }
  private save(): void {
    try {
      this.store?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Private windows may refuse storage; the game still works.
    }
    this.onChange();
  }

  get coins(): number {
    return this.data.coins;
  }
  get stars(): number {
    return Object.values(this.data.jobs).reduce((a, b) => a + b.stars, 0);
  }
  get level(): number {
    return LEVELS.filter((n) => this.stars >= n).length;
  }
  /** Stars that are missing for the next level, or null at the top. */
  get missing(): number | null {
    const next = LEVELS[this.level];
    return next === undefined ? null : next - this.stars;
  }
  best(id: string): Best | null {
    return this.data.jobs[id] ?? null;
  }
  open(job: Job): boolean {
    return job.level <= this.level;
  }

  /** Pays for a finished job. A repeat without a new star pays a third. */
  finish(job: Job, r: Result): Reward {
    const old = this.best(job.id);
    const before = this.level;
    if (!r.ok) return { coins: 0, stars: 0, record: false, level: null };
    const stars = Math.max(0, r.stars - (old?.stars ?? 0));
    const record = old !== null && (job.kind === 'drift' ? r.value > old.best : r.value < old.best);
    const full = job.pay * (0.4 + 0.2 * r.stars) * r.share;
    const coins = Math.round((full * (stars > 0 || !old ? 1 : 1 / 3)) / 5) * 5;
    this.data.jobs[job.id] = { stars: Math.max(r.stars, old?.stars ?? 0), best: !old || record ? r.value : old.best };
    this.data.coins += coins;
    this.save();
    return { coins, stars, record: record || !old, level: this.level > before ? this.level : null };
  }
  earn(coins: number): void {
    if (coins <= 0) return;
    this.data.coins += coins;
    this.save();
  }

  owns(item: string): boolean {
    return this.data.own.includes(item);
  }
  /** Buys a paint or a wheel colour once and for all. */
  buy(item: string, price: number): boolean {
    if (this.owns(item)) return true;
    if (this.data.coins < price) return false;
    this.data.coins -= price;
    this.data.own.push(item);
    this.save();
    return true;
  }
  get wheels(): string {
    return this.data.wheels;
  }
  setWheels(id: string): void {
    this.data.wheels = id;
    this.save();
  }
  step(part: Part): number {
    return this.data.parts[part];
  }
  price(part: Part): number | null {
    return PARTS[part].prices[this.step(part)] ?? null;
  }
  upgrade(part: Part): boolean {
    const price = this.price(part);
    if (price === null || this.data.coins < price) return false;
    this.data.coins -= price;
    this.data.parts[part]++;
    this.save();
    return true;
  }
  /** Sets the car up with the parts that were bought. */
  tune(t: Tune): void {
    t.power = 1 + 0.08 * this.step('engine');
    t.grip = 1 + 0.05 * this.step('tyres');
    t.brakes = 1 + 0.12 * this.step('brakes');
  }
}
