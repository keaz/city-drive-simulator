import * as THREE from 'three';
import { CAR, type CarPhysics } from './physics.ts';

const W = 1024;
const H = 256;
const LAMPS = 20;
const AMBER = '#ff9a26';

/** The screen behind the steering wheel: revs, speed and gear. */
export class Dashboard {
  readonly texture: THREE.CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private shown = '';

  constructor() {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    this.g = c.getContext('2d', { willReadFrequently: true })!;
    this.texture = new THREE.CanvasTexture(c);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;
    this.texture.anisotropy = 4;
  }

  update(p: CarPhysics): void {
    const speed = String(Math.round(p.speed * 3.6));
    const revs = (p.rpm / 1000).toFixed(1);
    const lit = Math.round(Math.min(1, p.rpm / CAR.redline) * LAMPS);
    const key = `${speed} ${revs} ${p.gearName}`;
    if (key === this.shown) return;
    this.shown = key;
    const g = this.g;
    const text = (t: string, x: number, y: number, size: number, colour: string): void => {
      g.font = `700 ${String(size)}px "DIN Alternate", "Avenir Next", "Segoe UI", sans-serif`;
      g.fillStyle = colour;
      g.fillText(t, x, y);
    };
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeStyle = AMBER;
    g.lineWidth = 5;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(166, 18);
    g.lineTo(858, 18);
    g.lineTo(984, 238);
    g.lineTo(40, 238);
    g.closePath();
    g.stroke();
    for (let i = 0; i < LAMPS; i++) {
      const hot = i >= LAMPS - 3;
      g.fillStyle = i < lit ? (hot ? '#ff2a18' : AMBER) : hot ? '#3a0a06' : '#2b1a08';
      g.fillRect(132 + i * 38.4, 194, 31, 24);
    }
    text(speed, 512, 96, 142, '#fff4e2');
    text('km/h', 512, 172, 28, AMBER);
    text(revs, 268, 104, 76, '#fff4e2');
    text('x1000 r/min', 268, 160, 26, AMBER);
    text(p.gearName, 756, 104, 96, '#fff4e2');
    text('gear', 756, 162, 26, AMBER);
    this.texture.needsUpdate = true;
  }
}
