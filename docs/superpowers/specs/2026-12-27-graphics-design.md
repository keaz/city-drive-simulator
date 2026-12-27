# New graphics

Approved on 2026-12-27 as stage 2 of 3, after the owner played stage 1 and found that the game still looked the same. The
aim is a change that anybody sees at once, at about 60 pictures per second on a laptop.

| Part | What it does | Where |
| --- | --- | --- |
| Moods | Day, sunset or night, each dry, wet or in the rain. The game starts at sunset on wet roads. | `src/core/moods.ts`, `src/core/sky.ts` |
| Wet roads | Puddles mirror the street: a ray through the picture, and the map of the city where that ends. | `src/core/post.ts`, `src/core/lit.ts` |
| Traffic | New car types with real lamps, windows and wheels, drawn in groups. | `src/traffic/carModels.ts` |
| People | Eight people in many clothes walk alone or in pairs. The car can never touch them. | `src/life` |
| Surfaces | Photos of brick, stone, plaster, roof tiles and cobbles; cracks, streaks and road repairs. | `src/world/surfaces.ts` |
| Player's car | Tail lamps, panel gaps, grilles, reflectors and fins on the back. The name stays. | `src/vehicle/playerCar.ts` |

## Decisions

- Wall photos and people load after the start, so that the wait stays short. Until then walls have plain colours.
- People step aside or stop; there is no accident with a person in this game. Children always walk with an adult.
- Phones get wall photos of half the size, and fewer people.
