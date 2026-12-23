# City Drive

A car simulator for the web browser: free driving through a modern city with traffic, by day or night.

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
| M | Sound on or off |
| Esc or P | Pause |

Gamepads and touch screens work too. Drag with the mouse to look around the car.

## The name on the car

The back of the car shows the name "Thejan". To change it, edit `NAME` at the top of `src/vehicle/nameBadge.ts`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm test` | Checks the car physics and the traffic |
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
- `src/core`: sky, light, shadows, reflections and picture effects. All materials share the light code in `light.ts`.
  `bake.ts` works out at the start how light bounces between the buildings.
- `src/ui`: menu, dashboard and sound. The sound is generated in code.

## Credits

- Car: [CarConcept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) by Eric Chadwick,
  © 2024 Darmstadt Graphics Group GmbH, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Changed: compressed, new paint colours, glass and number plate, a name on the back, a working dashboard screen.
- Sky and surface textures: [Poly Haven](https://polyhaven.com), CC0.
