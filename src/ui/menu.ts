import type { Time, Weather } from '../core/moods.ts';
import { el } from './hud.ts';

export type Quality = 'ultra' | 'high' | 'medium' | 'low';
export interface Settings {
  paint: number;
  time: Time;
  weather: Weather;
  traffic: number;
  quality: Quality;
  /** The driving line of a race shows where to brake. */
  line: boolean;
}
const KEY = 'city-drive-settings';
const DEFAULTS: Settings = { paint: 0, time: 'evening', weather: 'wet', traffic: 1, quality: 'high', line: true };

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

export type Page = 'jobs' | 'garage' | 'settings';

/** Start and pause screen. */
export class Menu {
  readonly root = el('div', 'menu');
  private readonly go: HTMLButtonElement;
  private readonly job = el('div', 'running');
  private readonly pages: Record<Page, HTMLElement>;
  private readonly tabs = new Map<Page, HTMLButtonElement>();
  open = true;
  page: Page = 'settings';
  onStart: () => void = () => undefined;
  onChange: (s: Settings, what: keyof Settings) => void = () => undefined;
  onPage: (p: Page) => void = () => undefined;
  onAgain: () => void = () => undefined;
  onLeave: () => void = () => undefined;
  private readonly settings: Settings;

  constructor(parent: HTMLElement, settings: Settings, jobs: HTMLElement, garage: HTMLElement) {
    this.settings = settings;
    const setup = el('div');
    this.pages = { jobs, garage, settings: setup };
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'City Drive'));
    this.go = el('button', 'go', 'Loading');
    this.go.disabled = true;
    this.go.onclick = () => this.onStart();
    panel.append(this.go);

    for (const [text, act] of [['Restart job', () => this.onAgain()], ['Leave job', () => this.onLeave()]] as const) {
      const b = el('button', '', text);
      b.onclick = act;
      this.job.append(b);
    }
    const bar = el('div', 'choice tabs');
    for (const [p, name] of [['jobs', 'Jobs'], ['garage', 'Garage'], ['settings', 'Settings']] as const) {
      const b = el('button', '', name);
      b.onclick = () => this.turn(p);
      this.tabs.set(p, b);
      bar.append(b);
    }
    panel.append(this.job, bar, jobs, garage, setup);
    this.job.hidden = true;

    setup.append(this.row('Time', this.choice('time', [['Day', 'day'], ['Sunset', 'evening'], ['Night', 'night']])));
    setup.append(this.row('Weather', this.choice('weather', [['Dry', 'dry'], ['After rain', 'wet'], ['Rain', 'rain']])));
    setup.append(this.row('Traffic', this.choice('traffic', [['Light', 0], ['Normal', 1], ['Heavy', 2]])));
    setup.append(this.row('Graphics', this.choice('quality', [['Ultra', 'ultra'], ['High', 'high'], ['Medium', 'medium'], ['Low', 'low']])));
    setup.append(this.row('Braking line', this.choice('line', [['On', true], ['Off', false]])));

    const keys = el(
      'dl',
      'keys',
      `<div><dt>↑ ↓</dt><dd>Accelerate, brake and reverse</dd></div>
       <div><dt>← →</dt><dd>Steer</dd></div>
       <div><dt>Space</dt><dd>Handbrake</dd></div>
       <div><dt>C</dt><dd>Change camera</dd></div>
       <div><dt>B</dt><dd>Look behind</dd></div>
       <div><dt>H</dt><dd>Horn, or siren with lights on and off</dd></div>
       <div><dt>L</dt><dd>Siren lights without the siren</dd></div>
       <div><dt>N</dt><dd>Day, sunset or night</dd></div>
       <div><dt>T</dt><dd>Go five seconds back</dd></div>
       <div><dt>R</dt><dd>Put the vehicle back on the road</dd></div>
       <div><dt>J</dt><dd>Show the way to the next job</dd></div>
       <div><dt>Enter</dt><dd>Try the same job again</dd></div>
       <div><dt>M</dt><dd>Sound on or off</dd></div>
       <div><dt>Esc</dt><dd>Pause</dd></div>`,
    );
    setup.append(
      keys,
      el(
        'p',
        'credits',
        `Sports car by Eric Chadwick, <a href="https://github.com/KhronosGroup/glTF-Sample-Assets" target="_blank" rel="noopener">Khronos CarConcept</a>, © Darmstadt Graphics Group GmbH, recoloured. The other vehicles by Comrade1280, <a href="https://sketchfab.com/3d-models/generic-civil-service-vehicles-pack-8ff2a13f30914932a70c7950cfa58465" target="_blank" rel="noopener">Generic civil service vehicles pack</a>, mirrored and with new light. Both <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, with a name added. Traffic by Comrade1280, <a href="https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5" target="_blank" rel="noopener">Generic passenger car pack</a>, CC BY 4.0, mirrored and with new paint. People: <a href="https://github.com/microsoft/Microsoft-Rocketbox" target="_blank" rel="noopener">Microsoft Rocketbox</a>, © Microsoft Corporation, MIT licence. Sky and surfaces: Poly Haven, CC0.`,
      ),
    );
    this.root.append(panel);
    parent.append(this.root);
    this.mark();
    this.turn(this.page);
  }

  /** Opens one of the three pages. */
  turn(p: Page): void {
    this.page = this.root.dataset['page'] = p;
    for (const k of Object.keys(this.pages) as Page[]) {
      this.pages[k].hidden = k !== p;
      this.tabs.get(k)!.setAttribute('aria-pressed', String(k === p));
    }
    this.onPage(p);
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
    this.root.querySelectorAll<HTMLElement>('.row .choice button').forEach((b) =>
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
  /** `job` offers to restart or leave the job that runs. */
  show(on: boolean, again = false, job = false): void {
    this.open = on;
    this.job.hidden = !job;
    this.root.classList.toggle('off', !on);
    if (again) this.go.textContent = 'Continue';
    if (on) this.go.focus({ preventScroll: true });
    else this.go.blur();
  }
}
