# City Drive

A car simulator for the web browser: drive freely through a modern city with traffic, by day or night, or take one of 26
jobs in its streets. There are eleven vehicles, from a sports car to a fire truck, and what you earn buys better parts.

## Run

```bash
pnpm install
pnpm dev --port 28080 --host 0.0.0.0
```

Open http://localhost:28080. It needs a browser with WebGL 2.

The first start takes a few seconds, because the graphics card has to prepare the shaders. The browser keeps the
result, so later starts take about a second. If the game does not run smoothly, choose Medium or Low graphics in the menu.

## Controls

| Key | Action |
| --- | --- |
| Arrow keys or WASD | Accelerate, brake and reverse, steer |
| Space | Handbrake |
| C | Camera: chase, far, front, and cockpit in the sports car |
| B | Look behind |
| H | Horn. Police car, ambulance and fire truck: siren with lights on and off |
| L | The lights without the siren, on and off. With the siren on: both off |
| N | Day or night |
| R | Put the vehicle back on the road |
| J | Show the way to the next job |
| Enter | Try the same job again |
| M | Sound on or off |
| Esc or P | Pause |

Gamepads and touch screens work too. Drag with the mouse to look around the car.

## Jobs, levels and garage

Coloured rings in the streets and dots on the map mark the jobs. Stop inside a ring to start.

| Job | What to do |
| --- | --- |
| Delivery | Bring goods from a shop to one or more others in time. Every crash damages them. |
| Race | Pass the gates in order. Your best run drives along as a ghost. |
| Drift run | Slide for points. Steer on full throttle; every change of side multiplies them. |
| Parking | Into the marked bay without touching anything. |

Every job has three stars. Stars raise the level, which opens more jobs and brings more traffic. Jobs, close passes and
clean driving earn coins for vehicles, paints, wheels, engine, tyres and brakes in the garage (pause menu). Nothing can be
lost: a job that went wrong starts again at once.

Progress is saved in the browser, separately on each device. Clearing the site data in the browser starts a new game.

## Vehicles

For now all vehicles are unlocked and free. To sell them for coins again, set `ALL_UNLOCKED` in `src/vehicle/vehicles.ts` to
`false`; the prices below then apply.

A tap on a vehicle in the garage puts it in the street behind the menu, also before it is bought. Tap one that you own to
drive it. During a job the vehicle stays the same.

| Vehicle | Coins | Good for |
| --- | --- | --- |
| Sports car | – | Races, drifting and parking. The only one with paints and wheels. |
| Taxi | 500 | Clean kilometres pay double |
| Postal van | 600 | Deliveries pay a quarter more |
| Road service truck | 750 | Deliveries pay a quarter more |
| Police car | 900 | Siren |
| Tow truck | 1,000 | Deliveries pay half more |
| Ambulance | 1,200 | Siren |
| School bus | 1,300 | Clean kilometres pay two and a half times as much |
| Garbage truck | 1,500 | Deliveries pay half more |
| City bus | 1,700 | Clean kilometres pay three times as much |
| Fire truck | 2,000 | Siren, and deliveries pay half more |

Each one has its own weight, power, grip, turning circle and sound. Jobs give slower vehicles more time, and best times are
kept for each vehicle. Drift runs and parking need one of the five shorter vehicles: sports car, taxi, postal van, road
service truck or police car. With the siren on, the other cars make room in the middle of the road and wait at junctions,
and a red light does not end a clean kilometre.

All numbers are in `src/vehicle/vehicles.ts`.

## The name on the back

The back of every vehicle shows the name "Thejan". To change it, edit `NAME` at the top of `src/vehicle/nameBadge.ts`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Checks the car physics, all vehicles, the traffic, the jobs and the saved progress |
| `pnpm typecheck` | Checks the types |
| `pnpm build` | Makes the finished game in `dist/` |
| `pnpm assets` | Rebuilds `public/assets/` from the downloads in `raw-assets/`. With names only these: `pnpm assets taxi bus` |

### Pictures made in Blender

The rooms behind the windows and the leaves are own renders. To make them again (only needed after a change in
`tools/blender`), run these before `pnpm assets`:

```bash
blender -b -P tools/blender/rooms.py -- raw-assets/baked
blender -b -P tools/blender/leaves.py -- raw-assets/baked
```

`still-day.webp` and `still-night.webp` are screenshots of the first view, 1600 × 900. The page shows one of them while
the game loads. Take them again if the first view changes. The small pictures in the garage, `vehicles/*.webp`, are cut out
of screenshots of the game as well, 320 × 200.

If the sky picture changes, work out `SKYLIGHT` in `src/core/sky.ts` again: it holds the mean light of the sky for every
direction.

## How it is made

- `src/vehicle`: car physics (tyres, weight shift, gearbox), the list of vehicles and their models, cameras, input. Only the
  vehicle in use is loaded.
- `src/world`: street plan, roads, buildings, trees, street furniture. All of it is generated in code.
- `src/traffic`: the other cars, how they drive and how they make room for a siren.
- `src/jobs`: the jobs, their rules, rings and gates, levels and saving. The list is made from the city's own shops, bays
  and streets. The tests drive every delivery and race and park in every bay with the sports car, and some of them with
  every other vehicle, to make sure that the times are fair.
- `src/core`: sky, light, shadows, reflections and picture effects. All materials share the light code in `light.ts`.
  `bake.ts` works out at the start how light bounces between the buildings.
- `src/ui`: menu, garage, dashboard, job cards and sound. The sound is generated in code.

## Credits

- Sports car: [CarConcept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) by Eric Chadwick,
  © 2024 Darmstadt Graphics Group GmbH, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Changed: compressed, new paint colours, glass and number plate, a name on the back, a working dashboard screen.
- The ten other vehicles:
  [Generic civil service vehicles pack](https://sketchfab.com/3d-models/generic-civil-service-vehicles-pack-8ff2a13f30914932a70c7950cfa58465)
  by [Comrade1280](https://sketchfab.com/comrade1280), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Changed: cut into one file per vehicle, mirrored for left-hand traffic, compressed, new light and lamps, a name on the back.
- Sky and surface textures: [Poly Haven](https://polyhaven.com), CC0.
