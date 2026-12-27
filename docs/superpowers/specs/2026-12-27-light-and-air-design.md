# Light, air and water

Asked for on 2026-12-27: "push the graphics as far as browser supports", with pictures as real as in a large game.
This is the part that needs no download. Better cars and photo-scanned surfaces need downloads, which are asked
for first.

## Why

The city had good surfaces and shadows, and still looked like a model: the air was empty, the light the same
everywhere, the sea a flat sheet, the mountains made of flat faces.

## Limits of a browser

No ray tracing on the graphics card, no meshes of millions of triangles, a small budget for downloads. Everything
here is done with the finished picture and with cheap maths in the materials.

## Approaches for the mirror on water

1. **Follow rays through the finished picture** (chosen): the pass that already mirrors wet streets also serves the
   water. It shows bridges, houses, mountains and the vehicle itself, and costs nothing where no water is in view.
2. **Draw the world a second time, upside down:** right also for what is off the screen, but twice the work.
3. **Sky only:** cheap. Kept for Low quality.

## What is built

| Part | Rules | Where |
| --- | --- | --- |
| Sunbeams | When the sun stands before the camera, the air glows along the lines to it. Trees and houses cut the beams. Not at night, in rain, or at Low quality. | `src/core/post.ts` |
| Cloud shadows | Soft shadows drift over city and land by day and in the evening. They take up to 60 % of the sunlight. | `src/core/lit.ts` |
| Water | Shallow water shows its bed, deep water turns dark. Foam at the shore and on low waves that roll up the beach. The water mirrors land, bridges and vehicles. | `src/world/outskirts.ts`, `src/core/post.ts` |
| Mountains | Ridges and gullies in the light; rock and snow follow them. | `src/world/far.ts` |
| Ultra | A fourth quality level: every pixel of a fine display, finer shadows, longer mirrored rays. The picture still gets coarser by itself when the frame rate falls. | `src/main.ts` |

## Ground photos

Approved on 2026-12-27 with "Download and build": photo-scanned ground from Poly Haven (CC0, 2K, 68.5 MB to download,
2.4 MB in the game). Eight sets in the layers of one texture, made by `tools/ground.mjs`, read by `src/world/ground.ts`.

| Photo | Used for |
| --- | --- |
| `coast_sand_01` | The beach, and broken stone on level rock |
| `cliff_side` | Rock faces of the land and of the mountains. It hangs on the face, so its layers lie level. |
| `rocky_terrain_02` | Low plants and stones on the hills and on the mountain meadows |
| `aerial_grass_rock` | Wide patches of moss and gravel in the meadows |
| `dry_ground_01` | Bare earth here and there |
| `forrest_ground_01` | The ground under the trees |
| `snow_02` | Grain of the snow on the mountains |
| `asphalt_04` | Older, paler asphalt on the roads outside the centre |

A photo gives detail only: it is divided by its mean colour and multiplied with the tone that was there before, so the
land keeps its colours. The walls of the houses already had photos (`tools/surfaces.mjs`); two more wall sets that
were offered were therefore not downloaded.

## Decisions

- High stays the default. Ultra is a choice, because it needs a strong graphics card.
- The ground picture for the light also holds the bare land, so the water knows its depth without extra work.
- Sunbeams need the blending of frames, which Low quality does not have.
- The underside of a bridge deck takes little light from below: the ground there lies in the deck's shadow, which the
  baked light does not know.

## Left out

- Vehicles with more detail and interiors: the free ones need the owner's own sign-in at Sketchfab.
- Light that bounces off moving things, and mirrors of what is off the screen.
- Clouds with depth. The sky stays a photo.
