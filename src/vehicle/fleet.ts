import * as THREE from 'three';
import { PlayerCar } from './playerCar.ts';
import type { Ride } from './ride.ts';
import { type Vehicle, VEHICLES } from './vehicles.ts';
import { WorkVehicle } from './workVehicle.ts';

/** The vehicles that have been shown so far. Each one is loaded when it is chosen for the first time. */
export class Fleet {
  readonly group = new THREE.Group();
  vehicle: Vehicle = VEHICLES[0]!;
  /** The one that stands in the street. */
  ride!: Ride;
  private readonly rides = new Map<Vehicle, Promise<Ride>>();
  private readonly mirror: { value: THREE.Texture };
  /** Goes up with every choice, so that a slow download cannot replace a later one. */
  private turn = 0;
  /** Gets a new vehicle ready to be drawn, before it is seen. */
  prepare: (r: Ride) => Promise<void> = () => Promise.resolve();
  /** While this is true the vehicle has to stay, and one that arrives late waits. */
  busy: () => boolean = () => false;
  /** Another vehicle took the place of the last one. */
  onSwap: () => void = () => undefined;

  constructor(mirror: { value: THREE.Texture }) {
    this.mirror = mirror;
  }

  /** Puts a vehicle in the place of the one before: at once if it has been there already, otherwise when it is loaded. */
  async show(v: Vehicle): Promise<void> {
    const turn = ++this.turn;
    let coming = this.rides.get(v);
    if (!coming) {
      coming = this.load(v);
      this.rides.set(v, coming);
      coming.catch(() => this.rides.delete(v)); // the next try loads it again
    }
    const ride = await coming;
    while (this.busy()) await new Promise((r) => setTimeout(r, 250));
    if (turn !== this.turn || ride === this.ride) return;
    for (const r of this.group.children) r.visible = r === ride.root;
    this.vehicle = v;
    this.ride = ride;
    this.onSwap();
  }
  private async load(v: Vehicle): Promise<Ride> {
    const ride = await (v.id === 'sports' ? PlayerCar.load(this.mirror) : WorkVehicle.load(v, this.mirror));
    ride.root.visible = false;
    this.group.add(ride.root);
    await this.prepare(ride);
    return ride;
  }
}
