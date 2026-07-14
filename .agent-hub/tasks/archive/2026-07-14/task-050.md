# Task 050: Drone Pilot — the Command Center that cannot be killed

## Assigned To
worker-2

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-2/task-050`

## Context
Your own task-039 C2 + C3. The operator named the Drone Pilot as a known problem area.
"The CC cannot be destroyed" is ONE user-visible bug with THREE independent causes — fix
fewer than all three and it stays immortal. Bundle them; that is deliberate.

## Requirements
1. **Payload contract:** `_dpHitProvider` emits `playerId` where the contract and every
   other provider emit `id` + `team` (abilities.js:3185/3188 vs modeFFA.js:978,
   modeTraining.js:675, docs:106-111). Make it conform — and consider whether the contract
   should be enforced rather than duck-typed, since this is the second field-name drift found.
2. **onHit ignores deployables:** `modeFFA`'s `onHit` only damages entities found in
   `state.players`, and deployables never are — so even a CORRECT id cannot damage the CC or
   drone. (The turret's own onHit calls `ent.takeDamage()` directly, which is why the
   asymmetry exists: it deals full damage but takes none.) This half lives in modeFFA.js.
3. **The destruction branch is unreachable dead code** (abilities.js:3265-3268):
   `takeDamage` sets `alive=false` AND `health=0` together, but destroy is nested inside
   `if (alive)` and then tests `health <= 0` — both can never hold. Even with (1) and (2)
   fixed, the CC has no death path.
4. Verify in-game: the CC and drone take damage from normal weapon fire AND can actually die.

## Seam
worker-1 (task 049) owns modeFFA.js's tick + socket teardown. You touch `onHit` ONLY.
