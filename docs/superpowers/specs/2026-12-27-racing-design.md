# Racing part

Approved on 2026-12-27 with "Yes, racing first". The owner wants graphics and gameplay similar to Forza Horizon. This is
the first of two parts and needs no download. The second part is open land, more cars to drive and denser scenery.

The game stays its own: no names, logos, cars or music of any other game.

## Why

Races were a drive against the clock, alone. Free drive paid a few coins now and then. A festival racing game feels
different: other cars to beat, something to win at every moment, and no punishment for a mistake.

## Approaches

1. **Rivals on rails with manners** (chosen): five other racers follow the course with a speed that fits every corner, pass
   slower cars where there is room, and can be pushed. They cost almost no computing time.
2. **Rivals with the full car physics:** most real, but five more physics cars and a driver for each cost speed and weeks of
   tuning before they stop crashing.
3. **More ghosts:** no work, but nothing to overtake and nothing to touch.

## What is built

| Part | Rules | Where |
| --- | --- | --- |
| Rivals | Five racers on a grid in two columns, the player behind them. The streets are closed for traffic. Stars: finish in time, reach the first three, win. The result shows the order. | `src/jobs/field.ts`, `run.ts`, `director.ts`, `src/traffic/traffic.ts` |
| Skill chain | Near misses, slides, speed and overtaking add points to one chain. Every skill raises the multiplier, up to 5. Three calm seconds pay it out (20 points for a coin, 150 coins at most), a crash loses it. In free drive and in races. | `src/jobs/skills.ts` |
| Feats | Four speed traps, three speed zones and two slide zones on open roads, three stars each, no menu and no stop. Stars count for the level, every new star pays 75 coins. | `src/jobs/feats.ts` |
| Rewind | T, Backspace, a gamepad button or the Back pad takes the vehicle five seconds back, with the clock, the gates and the racers of a job. As often as wanted, up to 20 seconds. | `src/main.ts`, `physics.ts`, `run.ts` |
| Braking line | In a race the arrows turn amber and red where the vehicle is too fast for what comes. A setting turns it off. | `src/jobs/markers.ts`, `director.ts` |
| Speed | Wider view and more camera pull at speed, the sides of the picture stream past, a little shake, louder wind, exhaust crackle on lift-off. | `src/vehicle/camera.ts`, `src/core/post.ts`, `src/ui/audio.ts` |

## Decisions

- No traffic during a race: rivals that queue at red lights are no race.
- The racers are as fast as the player's own vehicle allows: its pull at full throttle is measured, and they get a little
  less of it the further back they start. Later races have better racers. The old medal times were made for streets with
  traffic and gave racers that were far too slow on closed streets.
- The place right ahead of the player on the grid stays free, so that full throttle at the start rams nobody.
- Racers do not ram the player from behind: they go round, wait, or back up to get round a car that stands.
- Star limits of the speed feats come from a test driver; slower vehicles need less, and never more than 90% of their top
  speed.
- Rewind does not move the traffic back. Cars near the vehicle are cleared instead.

## Left out

- Jumps. The car cannot leave the ground yet; that belongs to the open land of the second part.
- The racers always look like cars, also when the player races a bus.
- Racers do not hit walls, parked cars or one another; they keep to the course.
