import * as THREE from 'three';
import { Environment } from './core/environment.ts';
import { shared } from './core/materials.ts';
import { Post } from './core/post.ts';
import { Reflections } from './core/reflections.ts';
import { clamp } from './core/rng.ts';
import { Traffic } from './traffic/traffic.ts';
import { Sound } from './ui/audio.ts';
import { el, Hud } from './ui/hud.ts';
import { loadSettings, Menu, type Quality } from './ui/menu.ts';
import { CarCamera } from './vehicle/camera.ts';
import { TyreEffects } from './vehicle/effects.ts';
import { Input } from './vehicle/input.ts';
import { CarPhysics } from './vehicle/physics.ts';
import { PAINTS, PlayerCar } from './vehicle/playerCar.ts';
import { buildCity, type City } from './world/city.ts';
import { boxPoints, overlap, overlapPost } from './world/colliders.ts';
import { at, type Piece } from './world/lanes.ts';
import { groundHeight } from './world/layout.ts';
import { SMALL } from './world/scatter.ts';

const LEVELS: Record<Quality, { pixels: number; shadow: number; samples: number; ao: boolean; blur: boolean; live: number; far: number }> = {
  high: { pixels: 1.5, shadow: 4096, samples: 4, ao: true, blur: true, live: 192, far: 340 },
  medium: { pixels: 1.1, shadow: 2048, samples: 4, ao: true, blur: true, live: 0, far: 240 },
  low: { pixels: 0.8, shadow: 1024, samples: 2, ao: false, blur: false, live: 0, far: 160 },
};
const TRAFFIC = [26, 58, 88];

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;

async function start(): Promise<void> {
  const settings = loadSettings();
  const menu = new Menu(ui, settings);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.2, 4000);
  camera.layers.enable(SMALL);
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_, done, total) => menu.progress(done / Math.max(total, 14));
  const loaded = new Promise<void>((r) => (manager.onLoad = r));

  let level = LEVELS[settings.quality];
  const [env, player, city] = await Promise.all([
    Environment.load(renderer, scene, level.shadow),
    PlayerCar.load(manager),
    Promise.resolve().then(() => buildCity(manager, Math.min(16, renderer.capabilities.getMaxAnisotropy()))),
  ]);
  await loaded;
  scene.add(city.group, player.root);
  player.setPaint(PAINTS[settings.paint] ?? PAINTS[0]!);

  const traffic = new Traffic(city.street.pieces, city.layout, city.street.parking);
  scene.add(traffic.group);
  const beacons = buildBeacons(city);
  scene.add(beacons);

  const car = new CarPhysics();
  car.ground = (x, z) => groundHeight(city.layout, x, z);
  const tyres = new TyreEffects();
  scene.add(tyres.group);
  const input = new Input();
  const view = new CarCamera(camera, canvas);
  view.blocked = (x, z) => city.colliders.solid(x, z);
  const hud = new Hud(ui, city.layout);
  const sound = new Sound();
  const post = new Post(renderer, { samples: level.samples, ao: level.ao, motionBlur: level.blur });
  const live = new Reflections(renderer, scene, 192);
  const middle = new THREE.Vector3();
  const facing = new THREE.Vector3();

  const place = (p: Piece, s: number, lane = p.road.lanes.length - 1): void => {
    const q = at(p, s, p.road.lanes[lane]!);
    car.reset(q.x, q.z, Math.atan2(p.fx, p.fz));
    traffic.clearNear(q.x, q.z, 14);
    view.snap(car);
    tyres.lift();
    post.cut = true;
  };
  /** Puts the car back in the nearest lane, facing the way that lane goes. */
  const recover = (): void => {
    let best = Infinity;
    let where: [Piece, number, number] | null = null;
    for (const p of city.street.pieces) {
      const s = clamp((car.x - p.x) * p.fx + (car.z - p.z) * p.fz, 8, p.len - 12);
      p.road.lanes.forEach((off, i) => {
        const q = at(p, s, off);
        const turned = Math.cos(car.yaw - Math.atan2(p.fx, p.fz)) < 0 ? 5 : 0;
        const d = Math.hypot(q.x - car.x, q.z - car.z) + turned;
        if (d < best) {
          best = d;
          where = [p, s, i];
        }
      });
    }
    if (where) place(...(where as [Piece, number, number]));
  };
  const home = city.street.pieces.find((p) => p.dir === 0 && p.road.index === 4 && p.from.j === 2)!;
  place(home, home.len * 0.45);

  const relight = (): void => {
    env.setNight(settings.night ? 1 : 0);
    env.capture(new THREE.Vector3(car.x, 3.2, car.z), [player.root, traffic.group, tyres.group]);
    player.setReflection(level.live ? live.texture : null);
    fresh = true;
  };
  let fresh = true;
  let scale = 1;
  const resize = (): void => {
    const w = Math.max(1, innerWidth);
    const h = Math.max(1, innerHeight);
    const ratio = Math.min(devicePixelRatio, level.pixels) * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    post.setSize(Math.max(1, Math.floor(w * ratio)), Math.max(1, Math.floor(h * ratio)));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post.cut = true;
  };
  const applyLevel = (): void => {
    level = LEVELS[settings.quality];
    post.options = { samples: level.samples, ao: level.ao, motionBlur: level.blur };
    const s = env.sun.shadow;
    s.mapSize.set(level.shadow, level.shadow);
    s.camera.far = level.far;
    s.map?.dispose();
    (s as { map: unknown }).map = null;
    scale = 1;
    fresh = true;
    player.setReflection(level.live ? live.texture : null);
    resize();
  };
  addEventListener('resize', resize);
  applyLevel();
  traffic.target = TRAFFIC[settings.traffic] ?? 58;
  let time = 20;
  const events = {
    crash: (v: number): void => {
      sound.crash(v);
      view.bump(v);
    },
    horn: (x: number, z: number): void => {
      const dx = x - car.x;
      const dz = z - car.z;
      sound.otherHorn(Math.hypot(dx, dz), -(dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw)) / 12);
    },
  };
  traffic.update(0.016, time, car, facing.set(0, 0, 0), events, true);
  relight();

  menu.onChange = (s, what) => {
    if (what === 'paint') player.setPaint(PAINTS[s.paint]!);
    if (what === 'night') relight();
    if (what === 'traffic') traffic.target = TRAFFIC[s.traffic]!;
    if (what === 'quality') applyLevel();
  };
  let begun = false;
  const play = (on: boolean): void => {
    document.body.classList.toggle('playing', on);
    menu.show(!on, begun);
    if (on) {
      sound.start();
      if (!begun) view.snap(car);
      begun = true;
      view.orbit = false;
      post.cut = true;
    } else sound.pause(true);
  };
  menu.onStart = () => play(true);
  input.onAction = (a) => {
    if (a === 'pause') {
      if (begun) play(menu.open);
      return;
    }
    if (menu.open) return;
    if (a === 'camera') {
      const names = { chase: 'Chase camera', far: 'Far camera', bonnet: 'Bonnet camera', cockpit: 'Cockpit camera' };
      hud.toast(names[view.next()]);
      post.cut = true;
    } else if (a === 'reset') recover();
    else if (a === 'night') menu.set('night', !settings.night);
    else if (a === 'mute') {
      sound.setMuted(!sound.muted);
      hud.toast(sound.muted ? 'Sound off' : 'Sound on');
    }
  };
  touchPads(input);

  const walls = (): void => {
    for (let pass = 0; pass < 2; pass++) {
      const cx = car.x + Math.sin(car.yaw) * 0.1;
      const cz = car.z + Math.cos(car.yaw) * 0.1;
      const me = boxPoints(cx, cz, car.yaw, 1.05, 2.17);
      for (const c of city.colliders.near(cx, cz, 3.2)) {
        const h = c.kind === 'poly' ? overlap(me, c.points) : overlapPost(me, c.x, c.z, c.r);
        if (!h) continue;
        car.x += h.nx * h.depth;
        car.z += h.nz * h.depth;
        const hard = car.impact(h.nx, h.nz, h.px, h.pz, 0, 1);
        if (hard > 0.6) events.crash(hard);
        break;
      }
    }
  };

  let last = performance.now();
  // Fewer pixels when the computer cannot keep up. If that does not help, something else sets the
  // pace (a slow screen, for example), so the sharp picture comes back.
  const pace = { sum: 0, n: 0, before: 0, from: 1, hold: 0 };
  const adapt = (real: number): void => {
    if (real > 0.2) return;
    pace.hold -= real;
    pace.sum += real;
    if (++pace.n < 90) return;
    const mean = pace.sum / pace.n;
    pace.sum = pace.n = 0;
    const go = (to: number): void => {
      scale = clamp(to, 0.5, 1);
      resize();
    };
    if (pace.before > 0) {
      const helped = mean < pace.before * 0.93;
      pace.before = 0;
      if (!helped) {
        pace.hold = 60;
        go(pace.from);
        return;
      }
    }
    if (mean > 1 / 50 && scale > 0.5 && pace.hold <= 0) {
      pace.before = mean;
      pace.from = scale;
      go(scale - 0.14);
    } else if (mean < 1 / 58 && scale < 1 && pace.hold <= 0) {
      pace.hold = 12;
      go(scale + 0.07);
    }
  };
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    const real = (now - last) / 1000;
    last = now;
    if (document.hidden) return;
    tick(clamp(real, 0.001, 0.05));
    adapt(real);
  };
  const tick = (dt: number): void => {
    const paused = menu.open && begun;
    if (!paused) {
      time += dt;
      shared.uTime.value = time;
      if (begun) {
        input.update(dt, car.speed);
        car.update(dt, input.controls);
        walls();
        tyres.update(dt, car);
      }
      camera.getWorldDirection(facing);
      traffic.update(dt, time, car, facing, events);
      city.street.updateSignals(time);
      const bend = input.controls.steer;
      player.sync(car, env.night, Math.abs(bend) > 0.4 && car.speed < 14 ? Math.sign(bend) : 0, time);
      if (view.view === 'cockpit') player.dashboard.update(car);
      sound.update(car, input.horn, view.view === 'cockpit');
      hud.update(dt, car, traffic.positions());
    }
    view.orbit = !begun;
    view.update(paused ? 0.0001 : dt, car, input.lookBack, time, player.body);
    (beacons.material as THREE.ShaderMaterial).uniforms['uOn']!.value = time % 1.6 < 0.9 ? 1 : 0;
    shared.uHeadDir.value.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    shared.uHeadPos.value.set(car.x, 0.66, car.z).addScaledVector(shared.uHeadDir.value, 2.05);
    if (level.live) {
      live.update(middle.set(car.x, 0.95 + car.heave, car.z), [player.root, tyres.group], fresh);
      if (fresh) player.setReflection(live.texture);
    }
    fresh = false;
    renderer.shadowMap.needsUpdate = true;
    post.render(scene, camera, dt, env.sunDirection, 1, { now: player.now, before: player.before });
  };
  resize();
  tick(0.016);
  menu.ready();
  requestAnimationFrame(frame);
  if (import.meta.env.DEV) Object.assign(window, { sim: { THREE, renderer, scene, camera, env, city, car, traffic, view, input, post, play, tick, menu, place, relight, live, settings } });
}

/** Blinking red lamps on the tallest roofs. */
function buildBeacons(city: City): THREE.Points {
  const g = new THREE.BufferGeometry().setFromPoints(city.beacons);
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uNight: shared.uNight, uOn: { value: 1 } },
    vertexShader: 'void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = clamp(1400.0 / -p.z, 2.0, 9.0); }',
    fragmentShader: 'uniform float uNight, uOn; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(14.0, 0.7, 0.4) * uOn, smoothstep(1.0, 0.2, d) * uNight); }',
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

/** On-screen buttons for phones and tablets. */
function touchPads(input: Input): void {
  const box = el('div', 'pads');
  const left = el('div');
  const right = el('div');
  const pad = (parent: HTMLElement, key: keyof Input['touch'], label: string, text: string, cls = ''): void => {
    const b = el('button', cls, text);
    b.setAttribute('aria-label', label);
    const set = (on: boolean) => (e: Event): void => {
      e.preventDefault();
      input.touch[key] = on;
    };
    b.addEventListener('pointerdown', set(true));
    for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, set(false));
    parent.append(b);
  };
  pad(left, 'left', 'Steer left', '◀');
  pad(left, 'right', 'Steer right', '▶');
  pad(right, 'hand', 'Handbrake', 'Hand', 'small');
  pad(right, 'brake', 'Brake', '▼');
  pad(right, 'gas', 'Accelerate', '▲');
  const top = el('div', 'top');
  const tap = (action: 'pause' | 'camera', label: string, text: string): void => {
    const b = el('button', 'small', text);
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => input.onAction(action));
    top.append(b);
  };
  tap('pause', 'Pause', 'II');
  tap('camera', 'Change camera', 'View');
  box.append(left, right, top);
  ui.append(box);
  addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true, passive: true });
}

start().catch((e: unknown) => {
  console.error(e);
  ui.replaceChildren(el('div', 'fault', 'The game could not start. It needs a browser with WebGL 2 and graphics acceleration turned on.'));
});
