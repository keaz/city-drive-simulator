# City Drive

A car simulator for the web browser: drive freely through a modern city with traffic, by day or night, or take one of 26
jobs in its streets and make your car better with what you earn.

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
| C | Camera: chase, far, bonnet, cockpit |
| B | Look behind |
| H | Horn |
| N | Day or night |
| R | Put the car back on the road |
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
clean driving earn coins for paints, wheels, engine, tyres and brakes in the garage (pause menu). Nothing can be lost:
a job that went wrong starts again at once.

Progress is saved in the browser, separately on each device. Clearing the site data in the browser starts a new game.

## The name on the car

The back of the car shows the name "Thejan". To change it, edit `NAME` at the top of `src/vehicle/nameBadge.ts`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Checks the car physics, the traffic, the jobs and the saved progress |
| `pnpm typecheck` | Checks the types |
| `pnpm build` | Makes the finished game in `dist/` |
| `pnpm assets` | Rebuilds `public/assets/` from the downloads in `raw-assets/` |

### Pictures made in Blender

The rooms behind the windows and the leaves are own renders. To make them again (only needed after a change in
`tools/blender`), run these before `pnpm assets`:

```bash
blender -b -P tools/blender/rooms.py -- raw-assets/baked
blender -b -P tools/blender/leaves.py -- raw-assets/baked
```

`still-day.webp` and `still-night.webp` are screenshots of the first view, 1600 × 900. The page shows one of them while
the game loads. Take them again if the first view changes.

If the sky picture changes, work out `SKYLIGHT` in `src/core/sky.ts` again: it holds the mean light of the sky for every
direction.

## How it is made

- `src/vehicle`: car physics (tyres, weight shift, gearbox), the car model, cameras, input.
- `src/world`: street plan, roads, buildings, trees, street furniture. All of it is generated in code.
- `src/traffic`: the other cars and how they drive.
- `src/jobs`: the jobs, their rules, rings and gates, levels and saving. The list is made from the city's own shops, bays
  and streets. The tests drive every delivery and race and park in every bay, to make sure that the times are
  fair.
- `src/core`: sky, light, shadows, reflections and picture effects. All materials share the light code in `light.ts`.
  `bake.ts` works out at the start how light bounces between the buildings.
- `src/ui`: menu, garage, dashboard, job cards and sound. The sound is generated in code.

## Credits

- Car: [CarConcept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) by Eric Chadwick,
  © 2024 Darmstadt Graphics Group GmbH, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Changed: compressed, new paint colours, glass and number plate, a name on the back, a working dashboard screen.
- Sky and surface textures: [Poly Haven](https://polyhaven.com), CC0.
