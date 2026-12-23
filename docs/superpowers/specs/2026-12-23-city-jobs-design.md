# City jobs, rewards and garage

Approved on 2026-12-23. Free drive stays as it is. Jobs are optional and give a reason to explore the city.

## Why

The game is a free drive without a goal. Players should want to come back: short tasks, clear rewards, and a
car that gets better. It must stay easy for children, so nothing can be lost and every try starts again at once.

## Approaches

1. **Jobs on the street** (chosen): glowing rings in the streets and on the map. You drive there, stop, and it starts.
   Needs markers and a map, but the city itself becomes the menu.
2. **Level list in the menu:** quicker to build and to reach, but the city turns into a backdrop.
3. **Score only, no jobs:** smallest change, but no goals and nothing to unlock.

## Rules

- **Start:** stop inside a ring for about half a second. Races and drift runs count down from three.
- **Three goals per job, one star each.** The card shows them before the start.

| Job | First star | Second star | Third star |
| --- | --- | --- | --- |
| Delivery | everything delivered in time | goods at least 80 % whole | a quarter of the time left |
| Race | bronze time | silver time | gold time |
| Drift run | first score | second score | third score |
| Parking | in the bay before time runs out | nothing touched | quick |

- **Delivery:** from a real shop to one, two or three others. Every crash damages the goods, and the pay with them.
- **Race:** gates in order, over real streets with traffic. The best run drives along as a ghost.
- **Drift run:** 60 seconds on drift tyres. Angle, speed and time make points. Each change of side in a chain multiplies
  them, up to five times, so circling in one place is not enough for three stars. A crash takes half of the open points.
- **Parking:** a free bay between parked cars. All four corners inside, straight, standing still for a second.
  The camera goes up and back, so that the bay stays in sight while reversing.
- **The way:** arrows on the road, a line on the map and a sign at each corner. J shows the way to the next job.
- **Pay:** coins by level and stars. A repeat without a new star pays a third.
- **Free drive:** close passes, clean kilometres and long slides earn a few coins.
- **Levels:** stars raise the level (10 levels, 78 stars). Levels 1 to 8 open 26 jobs; each level adds four cars to the traffic.
- **Garage:** new paints, wheel colours, and three steps each for engine, tyres and brakes. The six first paints stay free.
- **No game over:** Enter, a gamepad button or a tap puts the car back at the start of the job.
- **Saving:** in the browser's storage, separately on each device. Broken or missing data starts a new game.

## Parts

| File | Task |
| --- | --- |
| `src/jobs/route.ts` | street network: where a car is, shortest way, path along the lanes |
| `src/jobs/plan.ts` | the list of jobs, made from the city's own shops, bays and streets |
| `src/jobs/run.ts` | rules of a running job, without graphics |
| `src/jobs/skills.ts` | coins in free drive |
| `src/jobs/progress.ts` | coins, stars, levels, owned parts, saving |
| `src/jobs/markers.ts`, `ghost.ts` | rings, gates, bays, arrows and corner signs, best run |
| `src/jobs/director.ts` | connects the rules with car, traffic, sound and display |
| `src/ui/jobPanel.ts`, `jobList.ts`, `garage.ts` | display while driving, cards, pages of the pause menu |

The first five files run without a browser and have tests. Drift tyres and upgrades are factors on the car's own physics.

## Not part of this

Taxi rides, other vehicles, daily challenges, photo mode, rain, pedestrians.
