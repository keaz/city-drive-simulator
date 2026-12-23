import { PAINTS } from '../vehicle/playerCar.ts';
import { el } from './hud.ts';

export type Quality = 'high' | 'medium' | 'low';
export interface Settings {
  paint: number;
  night: boolean;
  traffic: number;
  quality: Quality;
}
const KEY = 'city-drive-settings';
const DEFAULTS: Settings = { paint: 0, night: false, traffic: 1, quality: 'high' };

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return { ...DEFAULTS };
  }
}
export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private windows may refuse storage; the game still works.
  }
}

/** Start and pause screen. */
export class Menu {
  readonly root = el('div', 'menu');
  private readonly go: HTMLButtonElement;
  open = true;
  onStart: () => void = () => undefined;
  onChange: (s: Settings, what: keyof Settings) => void = () => undefined;
  private readonly settings: Settings;

  constructor(parent: HTMLElement, settings: Settings) {
    this.settings = settings;
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'City Drive'));
    this.go = el('button', 'go', 'Loading');
    this.go.disabled = true;
    this.go.onclick = () => this.onStart();
    panel.append(this.go);

    const swatches = el('div', 'swatches');
    PAINTS.forEach((p, i) => {
      const b = el('button', 'swatch');
      b.style.setProperty('--c', `#${p.main.toString(16).padStart(6, '0')}`);
      b.title = p.name;
      b.setAttribute('aria-label', `Paint: ${p.name}`);
      b.onclick = () => this.set('paint', i);
      swatches.append(b);
    });
    panel.append(this.row('Paint', swatches));
    panel.append(this.row('Time', this.choice('night', [['Day', false], ['Night', true]])));
    panel.append(this.row('Traffic', this.choice('traffic', [['Light', 0], ['Normal', 1], ['Heavy', 2]])));
    panel.append(this.row('Graphics', this.choice('quality', [['High', 'high'], ['Medium', 'medium'], ['Low', 'low']])));

    const keys = el(
      'dl',
      'keys',
      `<div><dt>↑ ↓</dt><dd>Accelerate, brake and reverse</dd></div>
       <div><dt>← →</dt><dd>Steer</dd></div>
       <div><dt>Space</dt><dd>Handbrake</dd></div>
       <div><dt>C</dt><dd>Change camera</dd></div>
       <div><dt>B</dt><dd>Look behind</dd></div>
       <div><dt>H</dt><dd>Horn</dd></div>
       <div><dt>N</dt><dd>Day or night</dd></div>
       <div><dt>R</dt><dd>Put the car back on the road</dd></div>
       <div><dt>M</dt><dd>Sound on or off</dd></div>
       <div><dt>Esc</dt><dd>Pause</dd></div>`,
    );
    panel.append(keys);
    panel.append(
      el(
        'p',
        'credits',
        `Car model by Eric Chadwick, <a href="https://github.com/KhronosGroup/glTF-Sample-Assets" target="_blank" rel="noopener">Khronos CarConcept</a>, © Darmstadt Graphics Group GmbH, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, recoloured. Sky and surfaces: Poly Haven, CC0.`,
      ),
    );
    this.root.append(panel);
    parent.append(this.root);
    this.mark();
  }

  private row(label: string, control: HTMLElement): HTMLElement {
    const r = el('div', 'row', `<span>${label}</span>`);
    r.append(control);
    return r;
  }
  private choice<K extends keyof Settings>(key: K, options: readonly (readonly [string, Settings[K]])[]): HTMLElement {
    const box = el('div', 'choice');
    for (const [name, value] of options) {
      const b = el('button', '', name);
      b.dataset['key'] = key;
      b.dataset['value'] = String(value);
      b.onclick = () => this.set(key, value);
      box.append(b);
    }
    return box;
  }
  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settings[key] = value;
    saveSettings(this.settings);
    this.mark();
    this.onChange(this.settings, key);
  }
  private mark(): void {
    this.root.querySelectorAll('.swatch').forEach((b, i) => b.setAttribute('aria-pressed', String(i === this.settings.paint)));
    this.root.querySelectorAll<HTMLElement>('.choice button').forEach((b) =>
      b.setAttribute('aria-pressed', String(String(this.settings[b.dataset['key'] as keyof Settings]) === b.dataset['value'])),
    );
  }
  progress(k: number): void {
    this.go.textContent = `Loading ${String(Math.round(k * 100))}%`;
  }
  ready(): void {
    this.go.disabled = false;
    this.go.textContent = 'Drive';
    this.go.focus({ preventScroll: true });
  }
  show(on: boolean, again = false): void {
    this.open = on;
    this.root.classList.toggle('off', !on);
    if (again) this.go.textContent = 'Continue';
    if (on) this.go.focus({ preventScroll: true });
    else this.go.blur();
  }
}
