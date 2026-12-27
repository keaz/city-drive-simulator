import type { Jobs } from '../jobs/director.ts';
import { EDGE, WATER } from '../world/land.ts';
import type { CityLayout } from '../world/layout.ts';
import { CELL, type Outer, SIDE } from '../world/outer.ts';
import type { Path } from '../world/path.ts';
import type { CarPhysics } from '../vehicle/physics.ts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.innerHTML = html;
  return e;
};
/** Land, water and the streets outside the centre. One pixel is one metre. */
function drawWide(outer: Outer): HTMLCanvasElement {
  const c = el('canvas');
  c.width = c.height = EDGE * 2;
  const g = c.getContext('2d')!;
  // The land from its heights: water, shore and hills.
  const small = el('canvas');
  small.width = small.height = SIDE;
  const s = small.getContext('2d')!;
  const picture = s.createImageData(SIDE, SIDE);
  outer.land.forEach((h, i) => {
    const k = Math.min(1, Math.max(0, h / 40));
    const tone = h < WATER ? [38, 74, 104] : [32 + 22 * k, 44 + 22 * k, 40 + 10 * k];
    picture.data.set([...tone, 255], i * 4);
  });
  s.putImageData(picture, 0, 0);
  g.drawImage(small, -CELL / 2, -CELL / 2, SIDE * CELL, SIDE * CELL);
  g.translate(EDGE, EDGE);
  g.lineJoin = 'round';
  const line = (p: Path, width: number, colour: string): void => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    for (let i = 0; i < p.count; i++) g.lineTo(p.x[i]!, p.z[i]!);
    g.stroke();
  };
  const fast = (kind: string): boolean => kind === 'motorway' || kind === 'ramp';
  for (const { path, road } of outer.strips) if (!fast(road.kind)) line(path, road.half * 2, '#8b97a5');
  g.fillStyle = '#8b97a5';
  for (const { edge } of outer.crossings) {
    g.beginPath();
    for (const e of edge) g.lineTo(e.x, e.z);
    g.fill();
  }
  // The motorway runs above the other streets.
  for (const { path, road } of outer.strips) if (fast(road.kind)) line(path, road.half * 2, '#c9a35a');
  return c;
}
const ARC = 2 * Math.PI * 88 * 0.72;

/** Speed, revs, gear and the map. */
export class Hud {
  readonly root = el('div', 'hud');
  private readonly speed: HTMLElement;
  private readonly gear: HTMLElement;
  private readonly revs: SVGCircleElement;
  private readonly map = el('canvas', 'map');
  private readonly toastBox = el('div', 'toast');
  private readonly plan: HTMLCanvasElement;
  /** Everything outside the centre, coarser. */
  private readonly wide: HTMLCanvasElement;
  private readonly scale = 1.6;
  private readonly layout: CityLayout;
  private hide = 0;
  private shownSpeed = -1;

  constructor(parent: HTMLElement, layout: CityLayout, outer: Outer) {
    this.layout = layout;
    const dash = (r: number, len: number): string => `stroke-dasharray="${String(len)} ${String(2 * Math.PI * r)}"`;
    const ticks = Array.from({ length: 9 }, (_, i) => {
      const a = ((-129.6 + (i / 8) * 259.2 - 90) * Math.PI) / 180;
      const p = (r: number): string => `${String(100 + Math.cos(a) * r)} ${String(100 + Math.sin(a) * r)}`;
      return `<path d="M${p(74)}L${p(80)}" class="${i > 6 ? 'hot' : ''}"/>`;
    }).join('');
    const dial = el(
      'div',
      'dial',
      `<svg viewBox="0 0 200 200" aria-hidden="true">
        <g transform="rotate(140.4 100 100)" fill="none" stroke-width="7" stroke-linecap="butt">
          <circle cx="100" cy="100" r="88" class="track" ${dash(88, ARC)} />
          <circle cx="100" cy="100" r="88" class="revs" ${dash(88, 0)} />
        </g><g class="ticks">${ticks}</g></svg>
      <div class="num"><b>0</b><span>km/h</span></div><div class="gear">1</div>`,
    );
    this.speed = dial.querySelector('b')!;
    this.gear = dial.querySelector('.gear')!;
    this.revs = dial.querySelector('.revs')!;
    this.map.width = this.map.height = 360;
    this.root.append(this.map, dial, this.toastBox);
    parent.append(this.root);
    this.plan = this.drawPlan();
    this.wide = drawWide(outer);
  }

  toast(text: string, seconds = 1.7): void {
    this.toastBox.textContent = text;
    this.toastBox.classList.add('on');
    this.hide = seconds;
  }

  /** The street plan, drawn once. */
  private drawPlan(): HTMLCanvasElement {
    const { bounds: b, blocks } = this.layout;
    const s = this.scale;
    const c = el('canvas');
    const pad = 100;
    c.width = (b.x1 - b.x0 + pad * 2) * s;
    c.height = (b.z1 - b.z0 + pad * 2) * s;
    const g = c.getContext('2d')!;
    g.translate((pad - b.x0) * s, (pad - b.z0) * s);
    g.scale(s, s);
    g.fillStyle = '#8b97a5';
    g.fillRect(b.x0 - pad, b.z0 - pad, b.x1 - b.x0 + pad * 2, b.z1 - b.z0 + pad * 2);
    for (const k of blocks) {
      g.fillStyle = k.use === 'park' ? '#2f5138' : k.use === 'plaza' ? '#3d4650' : '#222a33';
      g.beginPath();
      g.roundRect(k.rect.x0 + 1, k.rect.z0 + 1, k.rect.x1 - k.rect.x0 - 2, k.rect.z1 - k.rect.z0 - 2, 6);
      g.fill();
    }
    return c;
  }

  update(dt: number, p: CarPhysics, cars: Iterable<{ x: number; z: number }>, jobs: ReturnType<Jobs['marks']>): void {
    if (this.hide > 0 && (this.hide -= dt) <= 0) this.toastBox.classList.remove('on');
    const v = Math.round(p.speed * 3.6);
    if (v !== this.shownSpeed) {
      this.shownSpeed = v;
      this.speed.textContent = String(v);
    }
    this.gear.textContent = p.gearName;
    const { redline } = p.spec;
    const r = Math.min(1, p.rpm / (redline * 1.08));
    this.revs.style.strokeDasharray = `${String(ARC * r)} ${String(2 * Math.PI * 88)}`;
    this.revs.classList.toggle('hot', p.rpm > redline * 0.93);

    const g = this.map.getContext('2d')!;
    const S = this.map.width;
    const zoom = 1.15;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2 - 4, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#1a2027';
    g.fillRect(0, 0, S, S);
    // Driving direction points up. Seen from above, +x is to the left when +z is up.
    g.translate(S / 2, S * 0.62);
    g.rotate(p.yaw + Math.PI);
    g.scale(zoom, zoom);
    g.translate(-p.x, -p.z);
    const b = this.layout.bounds;
    // Only the part that can be seen, or the browser moves the whole picture in every frame.
    const reach = 260;
    const [x, z] = [Math.min(EDGE - reach, Math.max(reach - EDGE, p.x)), Math.min(EDGE - reach, Math.max(reach - EDGE, p.z))];
    g.drawImage(this.wide, x - reach + EDGE, z - reach + EDGE, reach * 2, reach * 2, x - reach, z - reach, reach * 2, reach * 2);
    g.drawImage(this.plan, b.x0 - 100, b.z0 - 100, b.x1 - b.x0 + 200, b.z1 - b.z0 + 200);
    if (jobs.way) {
      const { points, from, colour } = jobs.way;
      g.strokeStyle = colour;
      g.lineWidth = 4.2;
      g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      g.moveTo(p.x, p.z);
      for (const q of points) if (q.d > from + 4) g.lineTo(q.x, q.z);
      g.stroke();
    }
    g.fillStyle = '#e8edf2';
    for (const c of cars) {
      g.beginPath();
      g.arc(c.x, c.z, 2.3, 0, 7);
      g.fill();
    }
    g.restore();
    // Jobs. The one that is wanted stays at the edge of the map while it is too far away.
    const [sin, cos] = [Math.sin(p.yaw + Math.PI), Math.cos(p.yaw + Math.PI)];
    for (const m of jobs.marks) {
      const [dx, dz] = [(m.x - p.x) * zoom, (m.z - p.z) * zoom];
      let x = S / 2 + dx * cos - dz * sin;
      let y = S * 0.62 + dx * sin + dz * cos;
      const far = Math.hypot(x - S / 2, y - S / 2) / (S / 2 - 18);
      if (far > 1) {
        if (!m.pin) continue;
        x = S / 2 + (x - S / 2) / far;
        y = S / 2 + (y - S / 2) / far;
      }
      g.beginPath();
      g.arc(x, y, m.pin ? 12 : 9, 0, 7);
      g.lineWidth = m.done ? 5 : 4;
      g.fillStyle = m.done ? '#1a2027' : m.colour;
      g.strokeStyle = m.done ? m.colour : '#11151a';
      g.fill();
      g.stroke();
    }
    g.setTransform(1, 0, 0, 1, S / 2, S * 0.62);
    g.fillStyle = '#ffb21a';
    g.strokeStyle = '#11151a';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, -17);
    g.lineTo(11, 12);
    g.lineTo(0, 6);
    g.lineTo(-11, 12);
    g.closePath();
    g.stroke();
    g.fill();
  }
}

export { el };
