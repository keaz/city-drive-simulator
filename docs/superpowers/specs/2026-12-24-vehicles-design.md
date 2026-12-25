# Vehicles: choose, buy and drive

Approved on 2026-12-24. The sports car stays the car everyone starts with.

## Why

Coins buy only paint and parts today. A new vehicle is a goal worth saving for, and each one should feel different, so
that the same city and the same jobs stay interesting.

## Approaches

1. **Ten working vehicles from one downloaded pack** (chosen): they belong together, have an inside, lamps and signs,
   and turn up in every child's idea of a city. One licence (CC BY 4.0) for all of them.
2. **Own vehicles made in code**, like the traffic: no download, but too plain to look at from two metres away.
3. **Single models from many authors:** the finest detail, but ten licences, ten styles and ten times the work.

## Rules

| Vehicle | Coins | Good for |
| --- | --- | --- |
| Sports car | – | races, drifting, parking; paints and wheels |
| Taxi | 500 | clean kilometres pay double |
| Postal van | 600 | deliveries pay a quarter more |
| Road service truck | 750 | deliveries pay a quarter more |
| Police car | 900 | siren |
| Tow truck | 1000 | deliveries pay half more |
| Ambulance | 1200 | siren |
| School bus | 1300 | clean kilometres pay two and a half times |
| Garbage truck | 1500 | deliveries pay half more |
| City bus | 1700 | clean kilometres pay three times |
| Fire truck | 2000 | siren, deliveries pay half more |

- **Garage:** the first row shows the vehicles. A tap puts one in the street behind the menu, also before it is bought.
- **Driving:** weight, power, grip, brakes, wheelbase, size, camera and engine sound are the vehicle's own. The ten pull
  away without wheel spin; only the sports car smokes its tyres. The cockpit camera is only for the sports car.
- **Engine, tyres and brakes** from the garage count for every vehicle. Paints and wheels are for the sports car.
- **Siren:** the horn key switches it on and off; L flashes the lights without it. Lamps flash, traffic makes room in the middle of the road and waits at
  junctions, and red lights do not count against a clean kilometre. After 8 seconds at a standstill everybody drives on.
- **Jobs:** deliveries and races work with every vehicle. Their times are stretched to what it can do, measured by the
  test driver. Drift runs and parking need a vehicle that fits (sports car, taxi, postal van, road service truck, police
  car); the ring says so otherwise.
- **Best runs** are kept for each vehicle, because a ghost of the sports car is no match for a bus. Stars count once for
  each job, whichever vehicle won them.
- **During a job** the vehicle stays the same. One that is still loading waits until the job is over.
- **The name** "Thejan" is on the back of every vehicle.
- **Loading:** only the vehicle in use is loaded, so the start stays as fast as before.
- **Left-hand traffic:** the models come from a country that drives on the right. They are mirrored, so that bus doors
  open to the pavement and the driver sits on the right.

## Parts

| File | Task |
| --- | --- |
| `tools/vehicles.mjs` | cuts the pack into one small file per vehicle |
| `src/vehicle/vehicles.ts` | the list: price, size, weight, engine, camera, sound, bonus |
| `src/vehicle/physics.ts` | drives whatever vehicle it is given |
| `src/vehicle/workVehicle.ts` | shows one of the ten, with wheels, lamps and signs |
| `src/vehicle/fleet.ts` | loads, prepares and swaps the vehicles |

All ten vehicles of the pack hold up in the light of this city, so none was left out.

## Not part of this

Passengers and taxi rides, trailers, working ladders, damage, paints for the ten vehicles.
