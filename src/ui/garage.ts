import { type Part, PARTS, type Progress } from '../jobs/progress.ts';
import { thousands } from '../jobs/plan.ts';
import { PAINTS, type Paint, RIMS, type Rims } from '../vehicle/playerCar.ts';
import { el } from './hud.ts';
import { coin, lock } from './icons.ts';

const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
export const paintItem = (i: number): string => `paint-${String(i)}`;
const rimItem = (r: Rims): string => `rims-${r.id}`;

/** Paint, wheels and better parts. What is not bought yet can be tried on the car behind the menu. */
export class Garage {
  readonly root = el('div', 'garage');
  private readonly progress: Progress;
  private readonly paints: HTMLButtonElement[] = [];
  private readonly rims: HTMLButtonElement[] = [];
  private readonly offer = el('div', 'offer');
  private readonly money = el('p', 'money');
  private readonly parts = el('div', 'parts');
  /** The paint that is chosen in the settings. */
  private paint: number;
  /** Something locked that is only being tried on. */
  private trial: { kind: 'paint'; i: number } | { kind: 'rims'; i: number } | null = null;
  onPaint: (i: number) => void = () => undefined;
  onLook: (paint: Paint, rims: Rims) => void = () => undefined;
  onTune: () => void = () => undefined;

  constructor(progress: Progress, paint: number) {
    this.progress = progress;
    this.paint = this.has(paint) ? paint : 0;
    const swatches = (list: readonly { name: string; main: number }[], label: string, into: HTMLButtonElement[], pick: (i: number) => void): HTMLElement => {
      const box = el('div', 'swatches');
      list.forEach((p, i) => {
        const b = el('button', 'swatch', lock);
        b.style.setProperty('--c', hex(p.main));
        b.title = p.name;
        b.setAttribute('aria-label', `${label}: ${p.name}`);
        b.onclick = () => pick(i);
        into.push(b);
        box.append(b);
      });
      return box;
    };
    const row = (label: string, box: HTMLElement): HTMLElement => {
      const r = el('div', 'row top', `<span>${label}</span>`);
      r.append(box);
      return r;
    };
    this.root.append(
      this.money,
      row('Paint', swatches(PAINTS, 'Paint', this.paints, (i) => this.pick('paint', i))),
      row('Wheels', swatches(RIMS, 'Wheels', this.rims, (i) => this.pick('rims', i))),
      this.offer,
      this.parts,
    );
    this.refresh();
  }

  private has(i: number): boolean {
    const p = PAINTS[i];
    return !!p && (!p.price || this.progress.owns(paintItem(i)));
  }
  private hasRims(i: number): boolean {
    const r = RIMS[i];
    return !!r && (!r.price || this.progress.owns(rimItem(r)));
  }
  private get fitted(): number {
    const i = RIMS.findIndex((r) => r.id === this.progress.wheels);
    return i >= 0 && this.hasRims(i) ? i : 0;
  }

  private pick(kind: 'paint' | 'rims', i: number): void {
    const own = kind === 'paint' ? this.has(i) : this.hasRims(i);
    this.trial = own ? null : { kind, i };
    if (own && kind === 'paint') {
      this.paint = i;
      this.onPaint(i);
    } else if (own) this.progress.setWheels(RIMS[i]!.id);
    this.refresh();
  }
  private buy(): void {
    const t = this.trial;
    if (!t) return;
    const [item, price] = t.kind === 'paint' ? [paintItem(t.i), PAINTS[t.i]!.price!] : [rimItem(RIMS[t.i]!), RIMS[t.i]!.price];
    if (this.progress.buy(item, price)) this.pick(t.kind, t.i);
  }
  /** Takes off what was only tried on. */
  reset(): void {
    this.trial = null;
    this.refresh();
  }

  /** Shows the car and the page as they are now. */
  refresh(): void {
    const { coins } = this.progress;
    const t = this.trial;
    const paint = t?.kind === 'paint' ? t.i : this.paint;
    const rims = t?.kind === 'rims' ? t.i : this.fitted;
    this.money.innerHTML = `${coin}<b>${thousands(coins)}</b> coins`;
    this.paints.forEach((b, i) => {
      b.classList.toggle('locked', !this.has(i));
      b.setAttribute('aria-pressed', String(i === paint));
    });
    this.rims.forEach((b, i) => {
      b.classList.toggle('locked', !this.hasRims(i));
      b.setAttribute('aria-pressed', String(i === rims));
    });
    this.offer.replaceChildren();
    if (t) {
      const what = t.kind === 'paint' ? { name: `${PAINTS[t.i]!.name} paint`, price: PAINTS[t.i]!.price! } : { name: `${RIMS[t.i]!.name} wheels`, price: RIMS[t.i]!.price };
      this.offer.append(el('span', '', what.name), this.price(what.price, 'Buy', () => this.buy()));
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
    this.onLook(PAINTS[paint]!, RIMS[rims]!);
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
