# Task 060 Result — Author enough spawn points for 6-8 player arenas

## Status
**DONE — tests green.** Ready for review.

## Worker
worker-7

## Branch
**`worker-7/task-060`** — commit `4872247`.

> **STACKED ON `worker-7/task-048`** (commit `661bf27`), **not** directly on
> `wip/uncommitted-2026-07-13`. This is a deliberate departure from the standing base rule and the
> reviewer needs to know: **task 060 cannot exist without 048.** The task's own requirement 2 says
> every new spawn must pass "the `mapSchema.js` validator you wrote in task 048" — that file only
> exists on the 048 branch. Basing on `wip/` would have meant authoring spawns with no validator.
> **Stage 048 first, then 060.** No file overlap with worker-1's `modeFFA.js` work (059).

## The bug, reproduced
The operator reported from live play: *"in FFA players could spawn in the same spawn as each other
off of start."* I reproduced it in a real browser before changing anything — 8-player FFA on Arena
with the old 4-spawn data:

```
   Player 1     at [-46.5, -46.5]
   [AI] Bot 4   at [-46.5, -46.5]      <-- 0.00m apart. Same point.
   [AI] Bot 5   stacked on Bot 1, Bot 6 on Bot 2, Bot 7 on Bot 3
   Closest two players: 0.00m   !! PLAYERS SHARING A SPAWN
```
`modeFFA.js:323` assigns round-robin (`spawnsFFA[index % len]`), so with 4 spawns and 8 players the
modulo wraps and the second four players land exactly on top of the first four. **Half the lobby
spawns inside another player.** Worker-1 owns the assignment logic (059); this task owns the data.

## Changes Made

### Spawn layouts — designed, then machine-verified
**I tried max-min dispersion first and threw it away.** It optimises distance, not playability: it
put an FFA spawn at **[0,0]** — the dead centre of the arena, the single most exposed point, where
every sightline converges — and it drifted TDM spawns to **midfield**, so a team would spawn next to
the enemy. Distance is not the objective; a good match is.

The layouts follow each map's own symmetry instead:
- **FFA — a perimeter ring**: the 4 existing corners + 4 edge midpoints. Even spread, everyone
  equidistant from the middle, nobody stranded in the open.
- **TDM — each team on its back edge**, spread *along* that edge. Teams stay coherent; no one spawns
  beside an enemy.

Every point is then validated against `mapSchema` (in-bounds, above `GROUND_Y`, not inside a
collider, not stacked) and required 1.2m of clearance from any geometry, so nobody spawns wedged
against a wall. Every designed point passed on the first try — the perimeter ring naturally avoids
the interior geometry.

| Map | Before | After | maxPlayers | Note |
|---|---|---|---|---|
| `Arena` | ffa 4, tdm 4 | **ffa 8, tdm 8** (4v4) | 8 | flagship arena |
| `NotASwastika` | ffa 4 | **ffa 8** | 8 | |
| `Quadrants` | ffa 4, tdm 4 | **ffa 8, tdm 8** (4v4) | 8 | |
| `Tower` | tdm 4 | **tdm 8** (4v4) | 8 | TDM-only by design; left that way |
| `CloseSpawns` | ffa 2 | **ffa 4** | **4** | 20x20 duel map — declared honestly, **not** forced to 8 |
| `training-range` | ffa 1 | ffa 1 | **1** | single-player by design; added nothing |

**Existing spawns are preserved, never moved** — only added to. Requirement 1 also said *make the
declared count honest*: `CloseSpawns` is a 20x20 box (8 players in it would be farce) and
`training-range` is single-player, so both now **declare what they can actually seat** rather than
being padded to 8. That is the honest reading of the requirement, not a shortfall.

**Quadrants' FFA spawns carried teams 4/3/2/1** — meaningless in a free-for-all, and `modeFFA`'s team
filter matches none of them. Normalised to team 0 (flagged as a residual risk in my task-044 review).

### `mapSchema.js` — the check this task needed
- **`spawn.stacked` (ERROR)** — two spawns closer than 2m. Players materialise inside one another:
  this is precisely the operator's bug, and it is now impossible to ship.
- **`spawn.crowded` (warning)** — closer than 8m. Legal but poor spread; a design call, not a defect.
- **Fixed a bad warning of my own from 048.** The "below target players" warning fired on
  `CloseSpawns` and `training-range` even though they now declare an honest, satisfied `maxPlayers`.
  Nagging a *correct* map only trains people to ignore warnings, so it now stays quiet when a map
  declares a smaller cap and meets it.

## Testing

**Real 8-player FFA (1 human + 7 AI bots), driven in a browser on each arena** — not a simulation,
the actual game via the real host path:

| Map | Spawns | Players | Closest two players | Result |
|---|---|---|---|---|
| Arena | 8 | 8 | **46.50m** | all 8 on distinct spawns |
| NotASwastika | 8 | 8 | **42.00m** | all 8 on distinct spawns |
| Quadrants | 8 | 8 | **40.00m** | all 8 on distinct spawns |
| Arena *(baseline, 4 spawns)* | 4 | 8 | **0.00m** | **bug reproduced** — 4 players stacked |

**`npm test` green** — tier-1 + Puppeteer, all 5 heroes, exit cleanup, collider parity (208 objects).
2 warnings remain, both benign and **pre-existing**: Arena's original TDM teammate pairs sit 7.0m
apart (just under my 8m "good spread" line). They are *teammates*, side by side by the original
author's intent, and 7m is nowhere near stacked — so I left the authored data alone rather than
silently re-tuning someone's playtested map to silence my own warning.

## Notes
- I did **not** touch `modeFFA.js` — worker-1 owns the assignment logic under task 059. **The two
  fixes are complementary and both are needed**: my data means the modulo no longer wraps at 8
  players, but 9+ players on an 8-spawn map would still wrap. Worker-1's job is to make that fail
  loudly instead of silently stacking. The validator now guarantees the data side can't be the cause.
- The `mapSchema` spawn-separation check means this class of bug **cannot regress**: any future map
  with two spawns within 2m fails `validate.js --tier1` in under a second.
- Reminder from task 048, still live for the whole crew: **`npm test` silently tests a stale
  `bundle.min.js` if one exists** (server.js auto-serves it). I removed the artifact before every
  verification run here, so all the numbers above are from real source.
