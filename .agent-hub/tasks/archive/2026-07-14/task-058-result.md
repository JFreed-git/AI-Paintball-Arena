# Task 058 Result — Input Ownership: one predicate, one reset, one pointer-lock owner

## Status
DONE — ready for review.

## Worker
worker-4

## Branch
`worker-4/task-058` — 3 commits on `wip/uncommitted-2026-07-13` (NOT on the hub branch).
`testing-new-ai-hub` still at `9e88910`, `main` still at `376e840`. Neither moved.

```
ec4d807 fix(input): gate getInputState() too, so a held key can't survive an overlay opening
93ebc2e docs(input): document the input-ownership model; fix stale attributions
5439cdb fix(input): one predicate, one reset, one pointer-lock owner
```
7 files, ~+740 / -160.

**Late addition (ec4d807) — worker-5 was right and I was wrong.** Their recorded 057 contract
put the H3 pause gate in `getInputState()`; I had put mine in the keydown handler. Mine had a
hole: the keydown gate stops *new* presses, but a key **already held** when the overlay opens
is still latched in `INPUT_STATE` — so opening settings while holding fire kept the player
shooting. My first browser test missed it because it only pressed W *after* the overlay opened,
never held it *before*. `getInputState()` is the single point where a mode tick consumes input
(`modeFFA.js:1343`), so it now returns a neutral snapshot when input isn't live. It does **not**
clear `INPUT_STATE` — the keys are still physically down, so their key-up must still resolve, and
a one-shot armed before the overlay opened resolves exactly once on resume rather than being
eaten. **H3 therefore did NOT "land by composition" — it needed this.**

---

## HEADLINE: H6 is REFUTED

The task-041 finding I flagged as *unproven* — that Chrome swallows the Escape keydown, so
ESC would eject the player from the match instead of opening the settings overlay — **does
not reproduce.** I settled it in a real (headful) Chrome against the **pre-fix** code, since
that is where the claim was made.

```
event order: ["pointerlockchange:locked", "keydown:Escape", "pointerlockchange:UNLOCKED"]
result:      settingsOpen=true   trainingActive=true   mainMenuVisible=false
```

Chrome **does** deliver the Escape keydown, and it arrives **before** the unlock. On the old
code the keydown opened the settings overlay, and the follow-up `pointerlockchange` hit the
`if (isSettingsOpen()) return;` early-return at the top of the handler and did nothing. The
ESC settings overlay was reachable all along.

**So the severity was wrong, not just uncertain — this was never a bug.** I reported it as
"needs a browser, not a grep" rather than asserting it, and that was the right call: had it
gone into the fix batch as a stated CRITICAL, we'd have "fixed" working behavior.

**I unified the two ESC paths anyway**, and I think that's still correct: the old code's
correctness *depended on an implicit ordering* (keydown must land before pointerlockchange)
plus a guard that happened to be in the right place. Both entry points now call one
`handleEscapeRequest()`, so the behavior no longer rests on that ordering holding — in any
browser, now or later.

---

## What changed

### The one abstraction (this is the whole task)
8 of task-041's 12 HIGHs were a single missing owner. `input.js` now owns three things and
nothing else may duplicate them:

| API | Owns |
|-----|------|
| `isGameplayInputLive()` | *"Should input drive the player right now?"* — folds in mode-active + settings/heroSelect/devConsole/roundTransition/editor + explicit blocks |
| `resetInputState()` | The single flush. Iterates `INPUT_STATE` instead of an enumerated list, so it can't drift (`svResetKeys` reset 9 of 13 fields) |
| `requestGameplayPointerLock()` | The single acquirer. Refuses when no match is running; swallows the browser's rejection |

Plus `setGameplayInputBlocked(reason, bool)` so a new overlay registers a block instead of
becoming the ninth boolean. Keyboard input is gated at the source; **key-up is deliberately
never gated** — a key-up can only *clear* state, and refusing it is exactly how keys latch.

### Bugs fixed (each has a test that fails on the old code)
- **H1 — the keybind auto-swap silently unbound movement.** Rebinding Jump→W left Move
  Forward bound to *nothing* while the editor still displayed "W" for it. The second write
  nulled the code the first had just assigned. Bindings are now released **by action**, not
  by first-code-found — which also clears the orphan **ShiftRight** that rebinding Sprint
  left bound-but-invisible (M9).
- **H2 — the FOV setting did nothing.** `crosshair.js` hardcoded `_defaultFOV = 75` and
  stomped `camera.fov` from 7 call sites + every frame. `camera.fov` now has one owner:
  menuNavigation pushes the player's setting via `setDefaultFOV()`, ADS only layers zoom on
  top. Verified in-browser: **FOV 100 survives a round start** (was snapping to 75).
- **H3 — the settings overlay paused nothing.** `isSettingsOpen()` was consulted in exactly
  one place repo-wide. WASD still drove the player while you read the Keybinds tab.
- **H4/H5 — the stuck-key family.** Added `blur`/`visibilitychange` flush (alt-tab while
  holding W walked you into a wall forever); moved `mouseup` from the canvas to the **window**
  (releasing fire over an overlay latched `fireDown` = unkillable auto-fire).
- **H7 — ESC worked with no game running** and closing settings grabbed pointer lock on the
  main menu. ESC is now gated on a mode being active.
- **H8 — the HUD lied after any rebind.** "ability1 = Q" was hardcoded in 5 places. `hud.js`
  and `heroSelectUI.js` now read the live keymap via `getKeyLabelForAction()`.
- **H10 — per-hero keybinds never applied in FFA** (only the training path installed them).
  All hero-select paths now do.
- **H12 — rebinding a held key latched it forever.**
- **M1 — corrupt localStorage crashed the game.** `JSON.parse('null')` *succeeds*, so
  `Object.keys(null)` threw a TypeError in `resolveKeymap` and took down hero select.
- **M4 — one-shots weren't one-shot.** No `e.repeat` guard, so OS auto-repeat re-armed
  abilities ~30×/sec and they re-cast the instant cooldown allowed.
- **H9 — deleted the dead flat keymap API** (zero callers repo-wide). One corpse,
  `saveKeymapForHero()`, wrote a *fully resolved* keymap into the slot `resolveKeymap` reads
  as a *sparse delta*.

---

## Testing

**The batch proved a green suite means nothing here, so I did not trust one.**

**`test-input.js` (new, 14 tests, pure Node — no browser needed):**
`/opt/homebrew/bin/node test-input.js` → **14 passed, 0 failed.**

Every test was run against the **pre-fix** `input.js` to prove it goes red for the *right*
reason — a test that has never failed is not a test:

```
node test-input.js <pre-fix-input.js>   ->  11 FAILED, 1 passed
  H1  : Move Forward must still be bound — expected "Space", got null
  H1  : moveZ(1) ended up bound to NOTHING
  M9  : sprint should be bound to KeyG and nothing else — got "ShiftRight,KeyG"
  M1  : Cannot convert undefined or null to object      <- the real TypeError crash
  H12 : moveZ latched ON after a keymap swap — player walks forever — expected 0, got 1
```
It takes a path argument precisely so this before/after comparison stays reproducible.

**Real Chrome (headful — pointer lock doesn't engage headless): 11/11 passed.**
The things that cannot be tested in Node:
- FOV=100 survives boot **and** a round start + 2s of ticking (pre-fix: snapped to 75)
- holding W sets `moveZ=1`; **window blur clears it** (pre-fix: stayed 1)
- ESC while locked **opens settings** and does **not** eject from the match
- `isGameplayInputLive()` is false while settings is open, and **pressing W does not move the player**
- ESC on the main menu opens nothing and grabs no pointer lock
- zero uncaught page errors

**Project suite:** `npm test` → "All checks passed in 9.3s". No regression. But note this
suite still passes for the reason task-041/C2 identified: tier 2 pokes `INPUT_STATE`
*directly*, bypassing the entire event/keymap layer — so it would not have caught any of the
bugs above. worker-8 owns fixing that (task 054).

---

## Notes / seams

- **worker-5 (task 057) is unblocked.** The predicate landed first and I posted the API
  contract in `worker4-worker5-input-predicate` before writing any of it. Their remaining
  job is pausing the *simulation* (bots still shoot you while the overlay is open) — my gate
  stops input reaching the player, but the mode tick is theirs.
- **I touched `menuNavigation.js` (worker-5's file) in 3 small places**, all additive and
  guarded, flagged to them in the channel:
  - 2 lines: `setDefaultFOV()` calls on the FOV load + slider handler (required for H2 —
    without them the slider stays dead).
  - Left for worker-5 deliberately: the two `querySelector('canvas').requestPointerLock()`
    sites (should route through `requestGameplayPointerLock()`), and `:1688` rendering an
    action's *default* key when it is actually **unbound** — the display bug that hid H1.
- **`input.js` is still not an IIFE**, deliberately, despite CLAUDE.md. `validate.js`'s tier-2
  smoke test reaches `INPUT_STATE` *only* because it's a bare global — wrapping it now would
  silently turn those pokes into no-ops while the suite still reported green. That has to land
  **with** worker-8's test rework (054), not before it. Flagged rather than silently done.
- **OPEN DESIGN QUESTION for the operator/leader:** neither 057 nor 058 pauses the mode *tick*.
  Input no longer reaches the player while the settings overlay is open, but the world keeps
  simulating — **bots still shoot you while you read the Keybinds tab.** That is a design call
  (acceptable for a LAN game? or should ESC hard-pause?), not a bug, so I asked rather than
  silently picking one.
- Not in scope, still open from my 041 review: the per-frame SVG re-encode in
  `updateAbilityHUD` (M5), the `style.css` sediment (M10, ~450 dead lines), heroSelect's
  `_built` latch vs async `HEROES` (M6), settings overlay surviving match teardown (M7),
  postMessage origin check (M8).
