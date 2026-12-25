import { type Part, PARTS, type Progress, vehicleItem } from '../jobs/progress.ts';
import { thousands } from '../jobs/plan.ts';
import { PAINTS, type Paint, RIMS, type Rims } from '../vehicle/playerCar.ts';
import { ALL_UNLOCKED, type Vehicle, vehicleOf, VEHICLES } from '../vehicle/vehicles.ts';
import { el } from './hud.ts';
import { coin, lock } from './icons.ts';

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
export const paintItem = (i: number): string => `paint-${String(i)}`;
const rimItem = (r: Rims): string => `rims-${r.id}`;

type Kind = 'paint' | 'rims';

/** Vehicles, paint, wheels and better parts. What is not bought yet can be looked at behind the menu. */
export class Garage {
  readonly root = el('div', 'garage');
  private readonly progress: Progress;
  private readonly tiles = new Map<Vehicle, HTMLButtonElement>();
  private readonly paints: HTMLButtonElement[] = [];
  private readonly rims: HTMLButtonElement[] = [];
  private readonly money = el('p', 'money');
  private readonly deal = el('div', 'deal');
  /** Paint and wheels, only for the sports car. */
  private readonly colours = el('div');
  private readonly offer = el('div', 'offer');
  private readonly parts = el('div', 'parts');
  /** The paint that is chosen in the settings. */
  private paint: number;
  /** Paint or wheels that are only being tried on. */
  private trial: { kind: Kind; i: number } | null = null;
  /** The vehicle behind the menu, or on its way there. */
  private shown: Vehicle;
  private state: 'there' | 'loading' | 'failed' = 'there';
  /** A job is running, so the vehicle has to stay. */
  busy = false;
  onPaint: (i: number) => void = () => undefined;
  onLook: () => void = () => undefined;
  onTune: () => void = () => undefined;
  onVehicle: (v: Vehicle) => Promise<void> = () => Promise.resolve();

  constructor(progress: Progress, paint: number) {
    this.progress = progress;
    this.paint = this.has('paint', paint) ? paint : 0;
    this.shown = this.chosen;

    const grid = el('div', 'rides');
    for (const v of VEHICLES) {
      const b = el('button', 'ride', `<img src="${import.meta.env.BASE_URL}assets/vehicles/${v.id}.webp" alt="" width="240" height="150" loading="lazy" draggable="false"><span>${v.name}</span>${v.price ? `<em>${lock}${thousands(v.price)}</em>` : ''}`);
      b.onclick = () => this.take(v);
      this.tiles.set(v, b);
      grid.append(b);
    }
    const row = (kind: Kind, label: string, list: readonly { name: string; main: number }[], into: HTMLButtonElement[]): HTMLElement => {
      const r = el('div', 'row top', `<span>${label}</span>`);
      const box = el('div', 'swatches');
      list.forEach((p, i) => {
        const b = el('button', 'swatch', lock);
        b.style.setProperty('--c', hex(p.main));
        b.title = p.name;
        b.setAttribute('aria-label', `${label}: ${p.name}`);
        b.onclick = () => this.pick(kind, i);
        into.push(b);
        box.append(b);
      });
      r.append(box);
      return r;
    };
    this.colours.append(row('paint', 'Paint', PAINTS, this.paints), row('rims', 'Wheels', RIMS, this.rims), this.offer);
    this.root.append(this.money, this.deal, grid, this.colours, this.parts);
    this.refresh();
  }

  // --- Vehicles.
  private get chosen(): Vehicle {
    return vehicleOf(this.progress.vehicle);
  }
  private owns(v: Vehicle): boolean {
    return ALL_UNLOCKED || !v.price || this.progress.owns(vehicleItem(v.id));
  }
  /** Shows a vehicle behind the menu. One that is already bought is taken for driving as well. */
  private take(v: Vehicle): void {
    if (this.busy) return;
    if (this.owns(v) && v !== this.chosen) this.progress.setVehicle(v.id);
    if (v === this.shown && this.state !== 'failed') {
      this.refresh();
      return;
    }
    this.shown = v;
    this.trial = null;
    const done = (state: 'there' | 'failed') => (): void => {
      if (this.shown !== v) return;
      this.state = state;
      this.refresh();
    };
    this.state = 'loading';
    this.onVehicle(v).then(done('there'), done('failed'));
    this.refresh();
  }

  // --- Paint and wheels.
  private item(kind: Kind, i: number): { item: string; name: string; price: number } {
    const p = PAINTS[i]!;
    const r = RIMS[i]!;
    return kind === 'paint' ? { item: paintItem(i), name: `${p.name} paint`, price: p.price ?? 0 } : { item: rimItem(r), name: `${r.name} wheels`, price: r.price };
  }
  private has(kind: Kind, i: number): boolean {
    if (!(kind === 'paint' ? PAINTS : RIMS)[i]) return false;
    const { item, price } = this.item(kind, i);
    return !price || this.progress.owns(item);
  }
  private get fitted(): number {
    const i = RIMS.findIndex((r) => r.id === this.progress.wheels);
    return i >= 0 && this.has('rims', i) ? i : 0;
  }
  private pick(kind: Kind, i: number): void {
    const own = this.has(kind, i);
    this.trial = own ? null : { kind, i };
    if (own && kind === 'paint') {
      this.paint = i;
      this.onPaint(i);
    } else if (own) this.progress.setWheels(RIMS[i]!.id);
    this.refresh();
  }
  /** Paint and wheels as the sports car wears them now, tried on or bought. */
  get look(): { paint: Paint; rims: Rims } {
    const t = this.trial;
    return { paint: PAINTS[t?.kind === 'paint' ? t.i : this.paint]!, rims: RIMS[t?.kind === 'rims' ? t.i : this.fitted]! };
  }

  /** Puts away what was only looked at. */
  reset(): void {
    this.trial = null;
    if (this.shown !== this.chosen || this.state === 'failed') this.take(this.chosen);
    else this.refresh();
  }

  /** Shows the page as things are now. */
  refresh(): void {
    const { look, shown, busy } = this;
    this.money.innerHTML = `${coin}<b>${thousands(this.progress.coins)}</b> coins`;
    const facts = `${String(Math.round(shown.top))} km/h, ${(shown.spec.mass / 1000).toFixed(1)} t`;
    const word = busy ? 'You can change vehicles after this job.' : this.state === 'loading' ? 'On its way …' : this.state === 'failed' ? 'It did not get here. Try again.' : shown.note;
    this.deal.innerHTML = `<div><h2>${shown.name}</h2><p>${word}</p><small>${facts}</small></div>`;
    if (!this.owns(shown))
      this.deal.append(
        this.price(shown.price, 'Buy', () => {
          if (this.progress.buy(vehicleItem(shown.id), shown.price)) this.take(shown);
        }),
      );
    for (const [v, b] of this.tiles) {
      b.classList.toggle('locked', !this.owns(v));
      b.setAttribute('aria-pressed', String(v === shown));
      b.disabled = busy && v !== shown;
    }

    this.colours.hidden = shown.id !== 'sports';
    this.paints.forEach((b, i) => {
      b.classList.toggle('locked', !this.has('paint', i));
      b.setAttribute('aria-pressed', String(PAINTS[i] === look.paint));
    });
    this.rims.forEach((b, i) => {
      b.classList.toggle('locked', !this.has('rims', i));
      b.setAttribute('aria-pressed', String(RIMS[i] === look.rims));
    });
    this.offer.replaceChildren();
    const t = this.trial;
    if (t) {
      const { item, name, price } = this.item(t.kind, t.i);
      this.offer.append(
        el('span', '', name),
        this.price(price, 'Buy', () => {
          if (this.progress.buy(item, price)) this.pick(t.kind, t.i);
        }),
      );
    }
    this.parts.replaceChildren(
      ...(Object.keys(PARTS) as Part[]).map((k) => {
        const n = this.progress.step(k);
        const r = el('div', 'part', `<span><strong>${PARTS[k].name}</strong><small>${PARTS[k].text}</small></span><i class="pips" role="img" aria-label="Step ${String(n)} of 3">${[0, 1, 2].map((i) => `<u class="${i < n ? 'on' : ''}"></u>`).join('')}</i>`);
        const price = this.progress.price(k);
        r.append(
          price === null
            ? el('span', 'full', 'Best')
            : this.price(price, 'Fit', () => {
                if (!this.progress.upgrade(k)) return;
                this.onTune();
                this.refresh();
              }),
        );
        return r;
      }),
    );
    this.onLook();
  }
  /** A button with a price. It only works with enough coins. */
  private price(price: number, label: string, act: () => void): HTMLElement {
    const short = price - this.progress.coins;
    const b = el('button', 'buy', `${label} ${coin}${thousands(price)}`);
    b.disabled = short > 0;
    b.title = short > 0 ? `${thousands(short)} coins missing` : '';
    b.onclick = act;
    return b;
  }
}
