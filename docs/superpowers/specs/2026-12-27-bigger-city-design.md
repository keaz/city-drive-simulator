# Bigger city

Approved on 2026-12-27 as stage 1 of 3. Stage 2 is graphics (time of day, rain, worn surfaces, better traffic cars),
stage 3 is life (people, taxi rides, photo mode). Both need downloads, which are asked for separately.

## Why

The city is 843 × 849 m, flat, and every street looks like the centre. After an hour a player has seen it all. A bigger
city needs places that differ, roads that are fun to drive in different ways, and reasons to go there.

## Approaches

1. **Districts round today's centre, detail only near the car** (chosen): the centre stays as it is, so stars and best times
   stay valid. Roads, traffic, map and jobs learn curves and height.
2. **Repeat the grid:** little work, but only more of the same streets.
3. **Unreal or Unity:** starts from zero, downloads too large for a browser and a phone.

## The map

About 2.4 × 2.4 km. x grows to the east, z to the south.

| Place | Where | What it is like |
| --- | --- | --- |
| Centre | middle | today's grid of 8 × 8 blocks, unchanged |
| Green Hills | west and north | houses with gardens, curved streets, a road over the hills |
| Seaside | east | avenue along the beach with hotels |
| River | south of the centre | two bridges, and the motorway crosses it twice |
| Old town | south-west bank | narrow streets on a hill, houses wall to wall |
| Harbour | south-east bank | warehouses, containers, cranes |
| Ring motorway | round everything | two lanes each way on a viaduct, four interchanges, a cable-stayed bridge |

## Rules

- Left-hand traffic everywhere, on ramps and motorway too. Cars from a ramp give way.
- A vehicle that ends up in the water is put back on the road.
- New jobs lie in the new places. Old jobs keep their ids, places and rules.
- 60 pictures a second on the Mac stays the target, and the start stays quick.

## How

- **Street plan as data.** `Path` is a line with height. A `Piece` (one direction of one street) may follow a path; pieces of the
  centre stay straight. Everything that places something on a road asks `at(piece, s, left)`, which gives height too.
- **Ground.** One function gives the height below a point. Where a viaduct crosses a road, the present height decides
  which of the two counts. Walls and posts can have a lower and an upper end for the same reason.
- **Light between the buildings** is worked out for a window of about 1.1 km that moves with the car, not once for the whole city.
  Heights in it are measured from the ground, so hills work like flat streets.
- **Detail near the car.** Everything is built once at the start, in tiles of 300 m, which takes about half a second. Small
  things (kerbs, shop fronts, signs, rails, trees) are only drawn near the car, and everything else only when in view. Building
  houses while driving turned out not to be needed.
- **Jobs.** `src/jobs/far.ts` plans 20 jobs outside the centre: 7 races, 3 drift runs, 4 bays and 6 deliveries. The 26 jobs of the
  centre are planned without the new streets, so they cannot change.

## Checks

The tests drive every new street and every new race, delivery and bay without touching anything, and make sure that every place
can be reached from every other.
