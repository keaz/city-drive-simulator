import * as THREE from 'three';
import { Bake } from './core/bake.ts';
import { RAYS, SMALL } from './core/layers.ts';
import { shared } from './core/light.ts';
import { OVERLAY, plain } from './core/lit.ts';
import { loadLate, pictureProgress, picturesLoaded } from './core/pictures.ts';
import { Post } from './core/post.ts';
import { Reflections } from './core/reflections.ts';
import { clamp } from './core/rng.ts';
import { SunShadows } from './core/shadows.ts';
import { Sky } from './core/sky.ts';
import { Jobs } from './jobs/director.ts';
import { Ghost } from './jobs/ghost.ts';
import { Markers } from './jobs/markers.ts';
import { planFar } from './jobs/far.ts';
import { planFeats } from './jobs/feats.ts';
import { planJobs, sorted } from './jobs/plan.ts';
import { Progress, type Store } from './jobs/progress.ts';
import { Net, spot } from './jobs/route.ts';
import { Traffic } from './traffic/traffic.ts';
import { Sound } from './ui/audio.ts';
import { Garage } from './ui/garage.ts';
import { el, Hud } from './ui/hud.ts';
import { JobList } from './ui/jobList.ts';
import { JobPanel } from './ui/jobPanel.ts';
import { loadSettings, Menu, type Quality } from './ui/menu.ts';
import { CarCamera } from './vehicle/camera.ts';
import { TyreEffects } from './vehicle/effects.ts';
import { Fleet } from './vehicle/fleet.ts';
import { Input } from './vehicle/input.ts';
import { CarPhysics } from './vehicle/physics.ts';
import { PAINTS, PlayerCar } from './vehicle/playerCar.ts';
import type { Signals } from './vehicle/ride.ts';
import { vehicleOf } from './vehicle/vehicles.ts';
import { beacon } from './vehicle/workVehicle.ts';
import { buildCity, type City } from './world/city.ts';
import { loadCars } from './traffic/carModels.ts';
import { Figures } from './life/figures.ts';
import { People } from './life/people.ts';
import { boxPoints, meets, outline, overlap, overlapPost } from './world/colliders.ts';
import { EDGE, WATER } from './world/land.ts';
import { at, beyond, on, type Piece } from './world/lanes.ts';
import { buildRain } from './world/rain.ts';

interface Level {
  /** Most screen pixels per CSS pixel, and edge samples per pixel. */
  pixels: number;
  samples: number;
  /** Size of each of the four shadow pictures. */
  shadow: number;
  ao: boolean;
  blur: boolean;
  steady: boolean;
  /** 1 for all shadow samples or 0 for a few, and steps of mirrored rays. */
  soft: readonly [number, number];
  /** Frames between two updates of what the car mirrors. */
  pace: number;
  /** People on the pavements. */
  people: number;
}
const LEVELS: Record<Quality, Level> = {
  // For a strong graphics card: every screen pixel of a fine display, finer shadows, longer mirrored rays.
  ultra: { pixels: 2, samples: 4, shadow: 3072, ao: true, blur: true, steady: true, soft: [1, 28], pace: 1, people: 72 },
  high: { pixels: 1.5, samples: 4, shadow: 2048, ao: true, blur: true, steady: true, soft: [1, 20], pace: 1, people: 72 },
  medium: { pixels: 1.1, samples: 4, shadow: 1536, ao: true, blur: true, steady: true, soft: [1, 16], pace: 2, people: 48 },
  low: { pixels: 0.8, samples: 2, shadow: 1024, ao: false, blur: false, steady: false, soft: [0, 0], pace: 3, people: 22 },
};
/** How far away people are still drawn in detail, m. */
const CLOSE_PEOPLE = 24;
/** Cars on the move for each setting. Every level of the player adds some, up to the most. */
const TRAFFIC = [26, 58, 88];
const MORE_CARS = 4;
const MOST_CARS = 88;

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;

/** Lets the browser draw and answer clicks before the next piece of work. */
const pause = (): Promise<void> =>
  new Promise((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => r();
    c.port2.postMessage(0);
  });

/** The browser's storage, or nothing where it is switched off. */
function storage(): Store | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

async function start(): Promise<void> {
  const settings = loadSettings();
  document.body.dataset['time'] = settings.time;
  const progress = new Progress(storage());
  const garage = new Garage(progress, settings.paint);
  const jobList = new JobList(progress);
  const menu = new Menu(ui, settings, jobList.root, garage.root);
  await new Promise((r) => {
    requestAnimationFrame(() => setTimeout(r));
    setTimeout(r, 80);
  });
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance' });
  // Asking for errors makes the browser wait for every shader, so only do it while developing.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.2, 5000);
  camera.layers.enable(SMALL);

  // Pictures and the vehicle load while the city is built.
  let parts = 0;
  const step = <T,>(v: T): T => {
    parts++;
    return v;
  };
  // On the first visit most of the time goes into translating shaders for the graphics card.
  const translated = (): number => {
    const list = (renderer.info.programs ?? []) as unknown as { isReady(): boolean }[];
    return list.length ? list.filter((p) => p.isReady()).length / list.length : 0;
  };
  const show = setInterval(() => menu.progress(Math.min(0.99, 0.15 * pictureProgress() + 0.08 * parts + 0.6 * translated())), 80);
  let level = LEVELS[settings.quality];
  const sky = new Sky();
  void sky.prepare(settings.time, settings.weather);
  const live = new Reflections(renderer, scene, 256);
  const fleet = new Fleet(live.uniform);
  const [, city] = await Promise.all([
    fleet.show(vehicleOf(progress.vehicle)).then(step),
    buildCity(Math.min(16, renderer.capabilities.getMaxAnisotropy()), pause).then(step),
    loadCars(),
  ]);
  scene.add(sky.dome, city.group, fleet.group);
  /** Paint and wheels are for the sports car; it gets them whenever it is taken out. */
  const dress = (): void => {
    if (!(fleet.ride instanceof PlayerCar)) return;
    fleet.ride.setPaint(garage.look.paint);
    fleet.ride.setRims(garage.look.rims);
  };
  garage.onLook = dress;
  garage.onVehicle = (v) => fleet.show(v);
  garage.onPaint = (i) => menu.set('paint', i);
  dress();
  await pause();
  const traffic = new Traffic(city.pieces, city.street.parking);
  scene.add(traffic.group);
  const people = new People(city.pieces, city.colliders);
  /** Their shapes come after the start, so nobody waits for them. */
  let figures: Figures | null = null;
  const upright = new THREE.Matrix4();
  const showPeople = (): void => {
    if (!figures) return;
    figures.begin();
    for (const p of people.parties)
      for (const m of p.people) figures.put(m.who, Math.hypot(m.x - camera.position.x, m.z - camera.position.z) < CLOSE_PEOPLE, upright.makeRotationY(m.yaw).setPosition(m.x, m.y, m.z), m.tone, m.phase, m.still);
    figures.end();
  };
  const beacons = buildBeacons(city);
  const rain = buildRain();
  scene.add(rain);
  scene.add(beacons);
  const shadows = new SunShadows(renderer);
  const post = new Post(renderer, { samples: level.samples, ao: level.ao, motionBlur: level.blur, steady: level.steady, mirror: level.soft[1] > 0 });
  await pause();
  const bake = new Bake(renderer, city.plan, city.area, 256);

  const car = new CarPhysics(fleet.vehicle.spec);
  car.ground = (x, z, y) => {
    const f = city.outer.footing(x, z, y);
    return f.base + f.kerb;
  };
  car.road = (x, z, y) => city.outer.footing(x, z, y);
  const tyres = new TyreEffects();
  scene.add(tyres.group);
  const input = new Input();
  const view = new CarCamera(camera, canvas);
  view.blocked = (x, z, y) => city.colliders.solid(x, z, y);
  view.touches = (x, z, y) => city.colliders.touches(boxPoints(x, z, 0, 0.6, 0.6), y);
  const hud = new Hud(ui, city.layout, city.outer);
  const sound = new Sound();
  const middle = new THREE.Vector3();
  const facing = new THREE.Vector3();

  /** Set when the view or the light changes all at once: everything that is drawn bit by bit is then drawn whole. */
  let fresh = true;
  const place = (p: Piece, s: number, lane = p.road.lanes.length - 1): void => {
    const q = at(p, s, p.road.lanes[lane]!);
    car.reset(q.x, q.z, q.yaw, q.y);
    traffic.clearNear(q.x, q.z, 14);
    view.snap(car);
    tyres.lift();
    post.cut = fresh = true;
  };
  /** Puts the car back in the nearest lane, facing the way that lane goes. */
  const recover = (): void => {
    let best = Infinity;
    let where: [Piece, number, number] | null = null;
    for (const p of city.pieces) {
      if (beyond(p, car.x, car.z, best + 12)) continue;
      const s = clamp(on(p, car.x, car.z).s, Math.min(8, p.len * 0.4), Math.max(p.len - 12, p.len * 0.5));
      p.road.lanes.forEach((off, i) => {
        const q = at(p, s, off);
        const turned = Math.cos(car.yaw - q.yaw) < 0 ? 5 : 0;
        const d = Math.hypot(q.x - car.x, q.z - car.z) + turned + 3 * Math.max(0, Math.abs(q.y - car.level) - 2);
        if (d < best) {
          best = d;
          where = [p, s, i];
        }
      });
    }
    if (where) place(...(where as [Piece, number, number]));
  };
  // An avenue with sun on it and a long way ahead.
  const home = city.street.pieces.find((p) => p.dir === 0 && p.road.index === 0 && p.from.j === 0)!;
  place(home, home.len * 0.55);

  const net = new Net(city.pieces);
  const markers = new Markers();
  const ghost = new Ghost(() => fleet.ride.shell(), storage());
  ghost.ground = (x, z, y) => city.outer.footing(x, z, y).base;
  scene.add(markers.group, ghost.mesh);
  const { bays, parking } = city.street;
  const inner = planJobs(new Net(city.street.pieces), city.shops, bays.filter((b) => !b.piece.path), parking, spot(home, home.len * 0.55));
  const jobs = new Jobs({
    list: sorted([...inner, ...planFar(net, city.farShops, city.lots, bays.filter((b) => b.piece.path), parking, inner)]),
    feats: planFeats(net),
    line: () => settings.line,
    net, progress, markers, ghost, sound, car, traffic,
    panel: new JobPanel(ui),
    place: (q) => place(q.piece, q.s, q.piece.road.lanes.indexOf(q.left)),
  });
  progress.tune(car.tune);
  garage.onTune = () => progress.tune(car.tune);

  const relight = (): void => {
    sky.set(renderer, settings.time, settings.weather);
    shadows.aim();
    rain.visible = settings.weather === 'rain';
    bake.light(car.x, car.z);
    fresh = true;
  };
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
    post.options = { samples: level.samples, ao: level.ao, motionBlur: level.blur, steady: level.steady, mirror: level.soft[1] > 0 };
    shared.uSoft.value.set(...level.soft, 1 / level.shadow);
    city.grass.group.visible = level.soft[1] > 0;
    if (level.soft[1] > 0) camera.layers.enable(RAYS);
    else camera.layers.disable(RAYS);
    shadows.resize(level.shadow);
    live.samples = level.samples;
    people.target = level.people;
    scale = 1;
    fresh = true;
    resize();
  };
  addEventListener('resize', resize);
  applyLevel();
  const crowd = (): void => {
    const cars = Math.min(MOST_CARS, (TRAFFIC[settings.traffic] ?? 58) + MORE_CARS * (progress.level - 1));
    // The streets of a race are closed.
    traffic.target = jobs.run?.job.kind === 'race' ? 0 : Math.round(cars * (jobs.run?.job.traffic ?? 1));
    document.body.classList.toggle('busy', !!jobs.run);
  };
  jobs.onTraffic = crowd;
  crowd();
  let time = 20;
  const events = {
    crash: (v: number): void => {
      sound.crash(v);
      view.bump(v);
      jobs.crash(v);
    },
    horn: (x: number, z: number): void => {
      const dx = x - car.x;
      const dz = z - car.z;
      sound.otherHorn(Math.hypot(dx, dz), -(dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw)) / 12);
    },
  };
  traffic.update(0.016, time, car, facing.set(0, 0, 0), events, true);
  shadows.add(scene);

  /** Moments to go back to: four for every second, the last twenty seconds. */
  const past: { time: number; car: unknown; jobs: unknown }[] = [];
  let noted = 0;
  const BACK = 5;
  const rewind = (): void => {
    const fit = past.filter((h) => jobs.same(h.jobs));
    const to = fit.findLast((h) => h.time <= time - BACK) ?? fit[0];
    if (!to || time - to.time < 1) {
      hud.toast('Nothing to go back to yet');
      return;
    }
    car.load(to.car);
    jobs.load(to.jobs);
    past.length = past.indexOf(to) + 1;
    traffic.clearNear(car.x, car.z, 16);
    view.snap(car);
    tyres.lift();
    post.cut = fresh = true;
    sound.play('count');
    hud.toast(`${String(Math.round(time - to.time))} seconds back`, 1.2);
  };

  /** What the lamps of the vehicle show. A lorry flashes while it backs up or stands at work, and everything that can flash does so in the garage. */
  let still = 0;
  /** The siren lamps flash without the siren. */
  let lights = false;
  const signals = (show = false): Signals => {
    const bend = input.controls.steer;
    const { siren } = fleet.vehicle;
    const flash = show || (siren ? traffic.siren || lights : car.gear < 0 || still > 1.5);
    const now = show ? performance.now() / 1000 : time;
    const { uSiren, uSirenTurn, uSirenA, uSirenB, uLamps } = shared;
    uSiren.value.w = 0;
    if (siren && flash) {
      const turn = beacon(now);
      const [up, ahead] = siren.at;
      uSiren.value.set(car.x + Math.sin(car.yaw) * ahead, car.level + car.climb * ahead + up, car.z + Math.cos(car.yaw) * ahead, 60 * uLamps.value);
      uSirenTurn.value.set(Math.sin(car.yaw + turn), Math.cos(car.yaw + turn));
      uSirenA.value.set(siren.lamps[0]);
      uSirenB.value.set(siren.lamps[1]);
    }
    return { night: uLamps.value, indicator: Math.abs(bend) > 0.4 && car.speed < 14 ? Math.sign(bend) : 0, flash, time: now };
  };
  // --- Another vehicle.
  const { horn: hornPad, lights: lightsPad } = touchPads(input);
  const emergency = (lamps: boolean, siren: boolean): void => {
    lights = lamps;
    traffic.setSiren(siren);
    hornPad.setAttribute('aria-pressed', String(siren));
    lightsPad.setAttribute('aria-pressed', String(lamps || siren));
  };
  /** Sets everything up for the size and the strengths of the vehicle that stands in the street. */
  const fit = (): void => {
    const v = fleet.vehicle;
    const { half, long, mid } = v.spec.shape;
    car.fit(v.spec);
    view.fit(v);
    jobs.fit(v);
    ghost.renew();
    post.box.set(half + 0.3, v.height + 0.4, long + mid + 0.33);
    tyres.lift();
    emergency(false, false);
    sound.fit(v);
    hornPad.textContent = v.siren ? 'Siren' : 'Horn';
    lightsPad.hidden = !v.siren;
    dress();
  };
  fleet.prepare = async (ride) => {
    shadows.add(ride.root);
    renderer.setRenderTarget(post.scene);
    await renderer.compileAsync(ride.root, camera, scene);
  };
  // No swap in the middle of a job, or while its result is on the screen.
  fleet.busy = () => !!jobs.run || (!menu.open && jobs.last !== null);
  fleet.onSwap = () => {
    fit();
    // A longer one may not fit where the last one stood.
    if (traffic.touches(car) || city.colliders.touches(outline(car, car.spec.shape), car.level)) recover();
    fleet.ride.sync(car, signals());
    post.cut = fresh = true;
  };
  fit();

  menu.onChange = (s, what) => {
    if (what === 'paint' && fleet.ride instanceof PlayerCar) fleet.ride.setPaint(PAINTS[s.paint]!);
    if (what === 'time' || what === 'weather') void sky.prepare(s.time, s.weather).then((still) => still && relight());
    if (what === 'traffic') crowd();
    if (what === 'quality') applyLevel();
  };
  const listJobs = (): void => jobList.fill(jobs.list, jobs.wanted);
  menu.onPage = (p) => {
    garage.busy = !!jobs.run;
    garage.reset();
    if (p === 'jobs') listJobs();
    if (p === 'garage' && begun) view.face(car);
    post.cut = true;
  };
  let begun = false;
  const play = (on: boolean): void => {
    const first = !begun;
    document.body.classList.toggle('playing', on);
    menu.show(!on, begun, !!jobs.run);
    garage.busy = !!jobs.run;
    garage.reset();
    if (on) {
      sound.start();
      if (first) {
        view.snap(car);
        // Somebody new is led to the first job.
        if (!progress.stars && !jobs.wanted) {
          jobs.guide(jobs.list[0]!);
          hud.toast('Follow the arrows and stop in the ring', 5);
        }
      }
      begun = true;
      if (first) menu.page = 'jobs';
    } else {
      sound.pause(true);
      menu.turn(menu.page);
    }
    post.cut = true;
  };
  menu.onStart = () => play(true);
  menu.onAgain = () => {
    play(true);
    jobs.again();
  };
  menu.onLeave = () => {
    jobs.leave();
    play(true);
  };
  jobList.onGuide = (job) => {
    if (jobs.run) jobs.leave();
    jobs.guide(job);
    listJobs();
    if (jobs.wanted) play(true);
  };
  input.onAction = (a) => {
    if (a === 'pause') {
      if (begun) play(menu.open);
      return;
    }
    if (menu.open) return;
    if (a === 'camera') {
      const names = { chase: 'Chase camera', far: 'Far camera', bonnet: 'Front camera', cockpit: 'Cockpit camera' };
      hud.toast(names[view.next()]);
      post.cut = fresh = true;
    } else if (a === 'rewind') {
      if (begun) rewind();
    } else if (a === 'reset') {
      if (!jobs.held) recover();
    } else if (a === 'again') {
      if (jobs.ended) jobs.again();
    } else if (a === 'next') jobs.next();
    else if (a === 'horn') {
      if (!fleet.vehicle.siren) return;
      emergency(lights, !traffic.siren);
      hud.toast(traffic.siren ? 'Siren on: the others make room in the middle' : lights ? 'Siren off, lights on' : 'Siren off');
    } else if (a === 'lights') {
      if (!fleet.vehicle.siren) return;
      // With the siren on, this switches off both.
      emergency(!(lights || traffic.siren), false);
      hud.toast(lights ? 'Lights on' : 'Lights off');
    } else if (a === 'night') menu.set('time', settings.time === 'day' ? 'evening' : settings.time === 'evening' ? 'night' : 'day');
    else if (a === 'mute') {
      sound.setMuted(!sound.muted);
      hud.toast(sound.muted ? 'Sound off' : 'Sound on');
    }
  };
  /** Out of the water and back from the end of the world. */
  const rescue = (): void => {
    const end = EDGE - 60;
    const { base, road } = city.outer.footing(car.x, car.z, car.level + 0.5);
    const wet = !road && base < WATER - 0.35;
    if (!wet && Math.abs(car.x) < end && Math.abs(car.z) < end) return;
    recover();
    hud.toast(wet ? 'Out of the water and back on the road' : 'The road ends here', 3);
  };
  const walls = (): void => {
    const { shape } = car.spec;
    for (let pass = 0; pass < 2; pass++) {
      const me = outline(car, shape);
      for (const c of city.colliders.near(car.x, car.z, shape.long + 1.1)) {
        if (!meets(c, car.level)) continue;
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
        car.update(dt, jobs.held ? { throttle: 0, brake: 0, steer: input.controls.steer, handbrake: true } : input.controls);
        walls();
        city.props.step(dt, car, camera.position, () => {
          sound.crash(2.2 + car.speed * 0.05);
          view.bump(1.1);
          jobs.smash();
        });
        rescue();
        tyres.update(dt, car, shared.uWet.value);
        tyres.trail(dt, traffic.positions(), car, shared.uWet.value);
        still = car.speed < 0.3 ? still + dt : 0;
      }
      camera.getWorldDirection(facing);
      traffic.update(dt, time, car, facing, events);
      if (figures) people.update(dt, car, facing);
      if (begun) jobs.update(dt, time);
      if (begun && time - noted >= 0.25) {
        noted = time;
        past.push({ time, car: car.save(), jobs: jobs.save() });
        if (past.length > 80) past.shift();
      }
      fleet.ride.sync(car, signals());
      if (view.view === 'cockpit' && fleet.ride instanceof PlayerCar) fleet.ride.dashboard.update(car);
      sound.update(car, { horn: input.horn && !fleet.vehicle.siren, siren: traffic.siren, inside: view.view === 'cockpit' });
      hud.update(dt, car, traffic.positions(), jobs.marks());
    }
    // Behind the garage page the camera goes round the car.
    view.orbit = !begun || (menu.open && menu.page === 'garage');
    view.bay = jobs.run?.job.kind === 'parking' ? jobs.run.job.bay : null;
    view.update(paused && !view.orbit ? 0.0001 : dt, car, input.lookBack, time, fleet.ride.body);
    if (paused && view.orbit) {
      traffic.show(time, car, camera.getWorldDirection(facing), view.room);
      fleet.ride.sync(car, signals(true));
    }
    (beacons.material as THREE.ShaderMaterial).uniforms['uOn']!.value = time % 1.6 < 0.9 ? 1 : 0;
    shared.uHeadDir.value.set(Math.sin(car.yaw), car.climb, Math.cos(car.yaw)).normalize();
    const { shape } = car.spec;
    const taller = fleet.vehicle.height - 1.2;
    shared.uHeadPos.value.set(car.x, car.level + 0.66 + taller * 0.15, car.z).addScaledVector(shared.uHeadDir.value, shape.long + shape.mid - 0.22);
    shared.uEye.value.copy(camera.position);
    showPeople();
    city.street.update(time, camera.position.x, camera.position.z);
    shadows.level = car.level;
    bake.follow(car.x, car.z);
    if (city.grass.group.visible) city.grass.update(camera.position.x, camera.position.z);
    shadows.update(camera, fresh);
    live.update(middle.set(car.x, 0.95 + taller * 0.4 + car.heave, car.z), [fleet.ride.root, tyres.group, rain], level.pace, fresh);
    fresh = false;
    // While everything stands still behind the menu, the vehicle is not blurred by its last movement.
    const { now, before } = fleet.ride;
    post.rush = begun && !menu.open && (view.view === 'chase' || view.view === 'far') ? clamp((car.speed - 22) / 40, 0, 1) : 0;
    post.render(scene, camera, dt, { now, before: paused ? now : before });
  };

  // All shaders are compiled side by side, then everything is drawn once behind the menu.
  await pause();
  const board = new THREE.PlaneGeometry(2, 2).deleteAttribute('normal'); // like the full-screen passes, or they would be compiled again
  const boards = (list: readonly THREE.Material[]): THREE.Scene => {
    const s = new THREE.Scene();
    for (const m of list) s.add(new THREE.Mesh(board, m));
    return s;
  };
  const passes: [THREE.WebGLRenderTarget | null, THREE.Scene, THREE.Camera][] = [
    [post.scene, scene, camera],
    [shadows.target, shadows.scene, shadows.cameras[0]!],
    [post.scene, boards([...post.materials, ...bake.materials, sky.material, live.material]), camera],
    [null, boards([post.last]), camera],
  ];
  await Promise.all([
    picturesLoaded(),
    ...passes.map(([target, what, from]) => {
      renderer.setRenderTarget(target);
      return renderer.compileAsync(what, from);
    }),
  ]);
  step(0);
  relight();
  // The first drawing with each shader is slow, so wait here until the graphics card is through with it.
  const drawn = async (): Promise<void> => {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (!mark) return;
    do await new Promise((r) => setTimeout(r, 8));
    while (gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED);
    gl.deleteSync(mark);
  };
  for (let i = 0; i < 2; i++) {
    tick(0.016);
    await drawn();
  }
  last = performance.now();
  clearInterval(show);
  if (progress.stars) menu.turn('jobs');
  menu.ready();
  document.body.classList.add('ready');
  requestAnimationFrame(frame);
  void (async () => {
    await loadLate();
    const f = await Figures.load(Math.max(...Object.values(LEVELS).map((l) => l.people)));
    const shades = new THREE.Scene();
    for (const m of f.group.children as THREE.InstancedMesh[]) shades.add(new THREE.InstancedMesh(m.geometry, (m.material as THREE.Material).userData['shadow'] as THREE.Material, 1));
    for (const [target, what, from] of [[post.scene, f.group, camera], [shadows.target, shades, shadows.cameras[0]!]] as const) {
      renderer.setRenderTarget(target);
      await renderer.compileAsync(what, from, scene);
    }
    scene.add(f.group);
    shadows.add(f.group);
    people.update(0, car, facing, true);
    figures = f;
  })().catch((e: unknown) => console.error('no people', e));
  if (import.meta.env.DEV) Object.assign(window, { sim: { THREE, renderer, scene, camera, sky, shadows, bake, shared, city, fleet, car, traffic, view, input, post, play, tick, menu, place, relight, live, settings, jobs, progress, garage, people } });
}

/** Blinking red lamps on the tallest roofs. */
function buildBeacons(city: City): THREE.Points {
  const g = new THREE.BufferGeometry().setFromPoints(city.beacons);
  const m = plain(
    'beacons',
    'void main(){ vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = clamp(1400.0 / -p.z, 2.0, 9.0); }',
    'uniform float uLamps, uOn; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vec3(14.0, 0.7, 0.4) * uOn, smoothstep(1.0, 0.2, d) * uLamps); }',
    { ...OVERLAY, uniforms: { uOn: { value: 1 } } },
  );
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

/** On-screen buttons for phones and tablets. */
function touchPads(input: Input): { horn: HTMLElement; lights: HTMLElement } {
  const box = el('div', 'pads');
  const left = el('div');
  const right = el('div');
  const pad = (parent: HTMLElement, key: keyof Input['touch'], label: string, text: string, cls = ''): HTMLElement => {
    const b = el('button', cls, text);
    b.setAttribute('aria-label', label);
    const set = (on: boolean) => (e: Event): void => {
      e.preventDefault();
      input.touch[key] = on;
    };
    b.addEventListener('pointerdown', set(true));
    for (const n of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(n, set(false));
    parent.append(b);
    return b;
  };
  pad(left, 'left', 'Steer left', '◀');
  pad(left, 'right', 'Steer right', '▶');
  pad(right, 'hand', 'Handbrake', 'Hand', 'small');
  pad(right, 'brake', 'Brake', '▼');
  pad(right, 'gas', 'Accelerate', '▲');
  const top = el('div', 'top');
  const tap = (action: 'pause' | 'camera' | 'lights' | 'rewind', label: string, text: string): HTMLElement => {
    const b = el('button', 'small', text);
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => input.onAction(action));
    top.append(b);
    return b;
  };
  tap('pause', 'Pause', 'II');
  tap('camera', 'Change camera', 'View');
  tap('rewind', 'Go five seconds back', 'Back');
  const horn = pad(top, 'horn', 'Horn or siren', 'Horn', 'small');
  horn.addEventListener('pointerdown', () => input.onAction('horn'));
  const lights = tap('lights', 'Siren lights', 'Lights');
  lights.classList.add('lights');
  box.append(left, right, top);
  ui.append(box);
  addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true, passive: true });
  return { horn, lights };
}

start().catch((e: unknown) => {
  console.error(e);
  ui.replaceChildren(el('div', 'fault', 'The game could not start. It needs a browser with WebGL 2 and graphics acceleration turned on.'));
});
