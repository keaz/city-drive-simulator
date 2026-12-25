import { CAR, type Spec } from './physics.ts';

// Everything that makes the vehicles differ, as plain numbers. The models come from tools/vehicles.mjs, which
// also prints their sizes.

/** For now every vehicle can be driven without buying it. `false` brings the prices back; what was bought stays bought. */
export const ALL_UNLOCKED: boolean = true;

export type VehicleId = 'sports' | 'taxi' | 'van' | 'service' | 'police' | 'tow' | 'ambulance' | 'schoolbus' | 'garbage' | 'bus' | 'fire';

/** How the engine and the horn sound. */
export interface Voice {
  /** Pitch at the highest speed of the engine against the sports car, and how much it rattles (0 to 1). */
  pitch: number;
  diesel: number;
  /** The two tones of the horn, Hz. */
  horn: readonly [number, number];
}

export interface Vehicle {
  id: VehicleId;
  name: string;
  price: number;
  /** One line for the garage: what it is good for. */
  note: string;
  /** Top speed, km/h. */
  top: number;
  spec: Spec;
  height: number;
  /** Place of the front camera: height, and distance ahead of the centre of mass. */
  front: readonly [number, number];
  /** Where the name goes on the back: to the left, up and behind the centre of mass, size (1 = sports car), and whether the paint below is dark. */
  badge: { x: number; y: number; z: number; size: number; dark: boolean };
  voice: Voice;
  /** The horn key switches this on and off: its sound, and its two lamps with their colours and their place (up and ahead). */
  siren?: { sound: 'police' | 'ambulance' | 'fire'; lamps: readonly [number, number]; at: readonly [number, number] };
  /** Pay for deliveries and for clean kilometres, 1 = normal. */
  delivery: number;
  clean: number;
  /** Seconds it loses to the sports car at each corner and on each kilometre of a race, as measured with the driver of the tests. */
  late: { corner: number; km: number };
  /** Points it gets for the same slides, 1 = sports car. Without it the vehicle is too long for drifting and parking. */
  slide?: number;
}

interface Build {
  /** kg, Nm, and km/h in the highest gear. */
  mass: number;
  torque: number;
  top: number;
  redline: number;
  grip: number;
  /** Axle to axle, share of the weight on the front wheels, half the distance between the wheels, and their radius. */
  base: number;
  nose: number;
  track: number;
  radius: number;
  /** Length and width of the body, and how far its back is behind the rear axle. */
  length: number;
  width: number;
  tail: number;
  lock: number;
  drag: number;
  lean: number;
  gears?: readonly number[];
  driven?: readonly [number, number];
}

const CAR_GEARS = [3.2, 2.0, 1.42, 1.05, 0.8] as const;
const TRUCK_GEARS = [5.2, 3.2, 2.1, 1.48, 1.0] as const;

/** Works out the rest of the numbers from what is known about a vehicle. */
function build(b: Build): { spec: Spec; top: number } {
  const rear = b.base * b.nose;
  const gears = b.gears ?? TRUCK_GEARS;
  const spec: Spec = {
    shape: { half: b.width / 2, long: b.length / 2, mid: b.length / 2 - rear - b.tail },
    mass: b.mass,
    inertia: (b.mass * (b.length ** 2 + b.width ** 2) * 0.8) / 12,
    // Lower than in reality: these are for driving round a city, not for tipping over in it.
    cgHeight: Math.min(0.72, 0.42 + b.mass / 24000),
    radius: b.radius,
    // Keeps the wheels as steady in the sums as those of the sports car.
    wheelInertia: CAR.wheelInertia * (b.mass / CAR.mass) * (b.radius / CAR.radius) ** 2 * (b.grip / CAR.grip),
    halfTrack: b.track,
    front: b.base - rear,
    rear,
    driven: b.driven ?? [0, 0.5],
    lock: b.lock,
    steering: b.mass > 4000 ? 2.4 : 3,
    gears,
    reverse: gears[0]! * 0.95,
    final: (b.redline * b.radius) / (9.549 * (b.top / 3.6) * gears.at(-1)!),
    idle: b.redline > 4000 ? 750 : 620,
    redline: b.redline,
    torque: b.torque,
    coast: b.torque * 0.1,
    launch: b.redline * 0.4,
    pull: Math.max(0.5, 0.84 - b.mass / 32000), // the heavier, the gentler it pulls away
    brakeTorque: b.mass * b.radius * 9.4,
    handbrakeTorque: b.mass * b.radius * 7.6,
    drag: b.drag,
    roll: 0.012,
    downforce: 0,
    grip: b.grip,
    springs: b.mass > 4000 ? 0.45 : 0.7,
    lean: b.lean,
  };
  return { spec, top: b.top };
}

export const VEHICLES: readonly Vehicle[] = [
  {
    id: 'sports', name: 'Sports car', price: 0, note: 'Made for races, drifting and parking',
    spec: CAR, top: 310, height: 1.2, front: [1.03, 1.5],
    badge: { x: 0, y: 0.7, z: 2.045, size: 1, dark: true },
    voice: { pitch: 1, diesel: 0, horn: [415, 523] },
    delivery: 1, clean: 1, late: { corner: 0, km: 0 }, slide: 1,
  },
  {
    id: 'taxi', name: 'Taxi', price: 500, note: 'Clean kilometres pay double',
    ...build({ mass: 1850, torque: 430, top: 195, redline: 5800, grip: 1, base: 2.9, nose: 0.54, track: 0.77, radius: 0.358, length: 5.32, width: 1.94, tail: 1.35, lock: 0.62, drag: 0.46, lean: 1.8, gears: CAR_GEARS }),
    height: 1.57, front: [1.18, 1.2],
    badge: { x: 0, y: 0.87, z: 2.735, size: 0.66, dark: false },
    voice: { pitch: 0.82, diesel: 0.1, horn: [370, 466] },
    delivery: 1, clean: 2, late: { corner: 1.51, km: 0.77 }, slide: 0.94,
  },
  {
    id: 'van', name: 'Postal van', price: 600, note: 'Deliveries pay a quarter more',
    ...build({ mass: 2300, torque: 370, top: 160, redline: 4600, grip: 0.95, base: 3.38, nose: 0.52, track: 0.83, radius: 0.391, length: 5.58, width: 1.98, tail: 1.18, lock: 0.68, drag: 0.85, lean: 2.1, gears: CAR_GEARS }),
    height: 2.06, front: [1.5, 1.85],
    badge: { x: 0, y: 0.8, z: 2.83, size: 0.8, dark: true },
    voice: { pitch: 0.7, diesel: 0.5, horn: [349, 440] },
    delivery: 1.25, clean: 1, late: { corner: 1.93, km: 1.43 }, slide: 0.87,
  },
  {
    id: 'service', name: 'Road service truck', price: 750, note: 'Deliveries pay a quarter more',
    ...build({ mass: 3200, torque: 530, top: 150, redline: 3800, grip: 0.92, base: 3.12, nose: 0.5, track: 0.8, radius: 0.423, length: 5.51, width: 2.08, tail: 1.39, lock: 0.66, drag: 0.95, lean: 2.1 }),
    height: 2.05, front: [1.52, 1.5],
    badge: { x: 0, y: 0.78, z: 2.675, size: 0.7, dark: true },
    voice: { pitch: 0.62, diesel: 0.75, horn: [330, 415] },
    delivery: 1.25, clean: 1, late: { corner: 2.21, km: 1.68 }, slide: 0.83,
  },
  {
    id: 'police', name: 'Police car', price: 900, note: 'Siren clears the road',
    ...build({ mass: 1900, torque: 560, top: 230, redline: 6200, grip: 1.06, base: 2.9, nose: 0.53, track: 0.77, radius: 0.358, length: 5.4, width: 1.94, tail: 1.35, lock: 0.62, drag: 0.48, lean: 1.4, gears: CAR_GEARS }),
    height: 1.62, front: [1.18, 1.15],
    badge: { x: 0, y: 0.87, z: 2.705, size: 0.66, dark: true },
    voice: { pitch: 0.86, diesel: 0, horn: [392, 494] },
    siren: { sound: 'police', lamps: [0xff1206, 0x0a2cff], at: [1.62, 0.1] }, delivery: 1, clean: 1, late: { corner: 1.07, km: 0.74 }, slide: 0.97,
  },
  {
    id: 'tow', name: 'Tow truck', price: 1000, note: 'Deliveries pay half more',
    ...build({ mass: 5200, torque: 820, top: 135, redline: 3000, grip: 0.88, base: 3.75, nose: 0.46, track: 0.84, radius: 0.398, length: 7.26, width: 2.2, tail: 2.34, lock: 0.72, drag: 1.4, lean: 2.4 }),
    height: 2.51, front: [1.85, 3.2],
    badge: { x: 0, y: 0.61, z: 3.56, size: 0.55, dark: true },
    voice: { pitch: 0.52, diesel: 0.9, horn: [294, 370] },
    delivery: 1.5, clean: 1, late: { corner: 2.68, km: 2.67 },
  },
  {
    id: 'ambulance', name: 'Ambulance', price: 1200, note: 'Siren clears the road',
    ...build({ mass: 4600, torque: 880, top: 150, redline: 3400, grip: 0.93, base: 4.18, nose: 0.46, track: 0.96, radius: 0.391, length: 7.21, width: 2.46, tail: 2.1, lock: 0.76, drag: 1.4, lean: 2.4 }),
    height: 2.69, front: [1.56, 2.5],
    badge: { x: 0, y: 0.77, z: 3.69, size: 1, dark: false },
    voice: { pitch: 0.58, diesel: 0.8, horn: [330, 415] },
    siren: { sound: 'ambulance', lamps: [0xff1206, 0xfff0dc], at: [2.7, 1.2] }, delivery: 1, clean: 1, late: { corner: 2.13, km: 1.62 },
  },
  {
    id: 'schoolbus', name: 'School bus', price: 1300, note: 'Clean kilometres pay two and a half times',
    ...build({ mass: 8200, torque: 1180, top: 115, redline: 2700, grip: 0.86, base: 4.8, nose: 0.42, track: 0.95, radius: 0.455, length: 8.27, width: 2.32, tail: 2.49, lock: 0.8, drag: 2, lean: 2.8 }),
    height: 2.79, front: [1.82, 2.65],
    badge: { x: 0, y: 1.38, z: 4.45, size: 0.85, dark: false },
    voice: { pitch: 0.46, diesel: 0.95, horn: [277, 349] },
    delivery: 1, clean: 2.5, late: { corner: 2.95, km: 4.03 },
  },
  {
    id: 'garbage', name: 'Garbage truck', price: 1500, note: 'Deliveries pay half more',
    ...build({ mass: 11500, torque: 1560, top: 110, redline: 2500, grip: 0.84, base: 4.15, nose: 0.4, track: 0.98, radius: 0.485, length: 8, width: 2.36, tail: 2.51, lock: 0.74, drag: 2.3, lean: 2.4 }),
    height: 2.95, front: [1.9, 3.85],
    badge: { x: 0, y: 0.64, z: 4.04, size: 0.8, dark: true },
    voice: { pitch: 0.42, diesel: 1, horn: [233, 294] },
    delivery: 1.5, clean: 1, late: { corner: 3.2, km: 5.23 },
  },
  {
    id: 'bus', name: 'City bus', price: 1700, note: 'Clean kilometres pay three times',
    ...build({ mass: 11000, torque: 1500, top: 110, redline: 2500, grip: 0.86, base: 6.31, nose: 0.42, track: 0.95, radius: 0.454, length: 10.4, width: 2.32, tail: 2.08, lock: 0.9, drag: 2.1, lean: 2.6 }),
    height: 2.63, front: [1.75, 5.6],
    badge: { x: 0, y: 1.72, z: 4.57, size: 1.4, dark: true },
    voice: { pitch: 0.42, diesel: 0.85, horn: [262, 330] },
    delivery: 1, clean: 3, late: { corner: 3.17, km: 5.31 },
  },
  {
    id: 'fire', name: 'Fire truck', price: 2000, note: 'Siren clears the road, deliveries pay half more',
    ...build({ mass: 11800, torque: 2200, top: 125, redline: 2700, grip: 0.88, base: 4.3, nose: 0.42, track: 0.92, radius: 0.532, length: 8.72, width: 2.34, tail: 2.36, lock: 0.76, drag: 2.3, lean: 2.4 }),
    height: 3.06, front: [1.9, 4.4],
    badge: { x: 0.71, y: 1.85, z: 3.88, size: 0.7, dark: true },
    voice: { pitch: 0.46, diesel: 1, horn: [208, 262] },
    siren: { sound: 'fire', lamps: [0xff1206, 0xfff0dc], at: [2.75, 3.4] }, delivery: 1.5, clean: 1, late: { corner: 2.77, km: 3.04 },
  },
];

export const vehicleOf = (id: string): Vehicle => VEHICLES.find((v) => v.id === id) ?? VEHICLES[0]!;
