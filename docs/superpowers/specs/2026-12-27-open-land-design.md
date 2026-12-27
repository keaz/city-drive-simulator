# Open land and far view

Approved on 2026-12-27 with "Build graphics". Second part of the wish for graphics and gameplay similar to Forza Horizon,
after the racing part. No download. More cars to drive stay for later: they need a download, which is asked for first.

## Why

The city looked finished, the land round it did not: a flat green carpet up to a bare edge, roads that nothing stood
beside, and nothing to see or feel when a vehicle left the asphalt or drove through the rain.

## Approaches for the grass

1. **A square of grass that goes along with the vehicle** (chosen): 4,600 places in a square of 140 m. A place that
   falls out at the back comes in again at the front with what grows there. Cost does not grow with the size of the land.
2. **Grass placed once for all the land:** simple, but 9 km² need millions of tufts.
3. **Grass painted in the ground shader only:** no cost, and no depth: it is what was there before.

## What is built

| Part | Rules | Where |
| --- | --- | --- |
| Grass and flowers | Tufts on all open land outside the centre, long grass and flowers in patches. Not on streets, sand, rock, paving or in houses; thin under the woods. Ends 68 m from the eye. Off at low quality. | `src/world/grass.ts` |
| Mountains | A range with woods, rock and snow to the west, north and south, out to 3.2 km. The sea stays open to the east. | `src/world/far.ts` |
| Dust | Off the road the wheels throw up dry earth, more when they spin or slide. None when it is wet. | `src/vehicle/effects.ts` |
| Spray | On a wet road every car above 25 km/h trails a mist: the player's vehicle, the racers and the traffic near it. | `src/vehicle/effects.ts` |
| Soft ground | Off the road: a fifth less grip, drag at the wheels, and small bumps. | `src/vehicle/physics.ts` |
| Things that break | About 2,100 fence panels along the country roads, 380 marker posts, 160 arrow boards on bends, 245 bales of hay. A hit costs a little speed (hay the most), throws the pieces, and adds "Smash" to the skill chain. They stand again 240 m behind the vehicle. | `src/world/props.ts` |

## Decisions

- Trees, lamps, walls and houses stay solid. Only what is added here breaks.
- The racers and the traffic do not break anything and do not leave the road.
- Breaking is not a crash: the skill chain goes on, and a delivery takes no damage from it.
- Rewind does not mend what was broken.
- The mountains are not land to drive on. The world still ends at the hills beyond the motorway.

## Left out

- Jumps, as in the racing part: the car cannot leave the ground.
- Mud, water splashes in the river, and tracks that the wheels leave in the grass.
- Other colours of the seasons.
