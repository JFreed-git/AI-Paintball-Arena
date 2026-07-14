# Task 083 — Result

## Status
**DONE.** The task's premise is **REFUTED**, on measurement, by an instrument that passes both of its
own controls. **Zero product code changed** — this is a tooling + findings task.

## Worker
worker-4. Branch **`worker-4/task-083`** @ **`fcf489f`** (based on `333b63f`, an ancestor of
`integration/fix-batch-1`).

Two commits:
- `6ea7a9f` — the rescued WIP harness (see *Notes: the respawn*), committed unreviewed so the SHA exists.
- `fcf489f` — the rebuilt harness and the real finding.

## Changes Made
**One file: `tools/verify-gesture-gated.js`** (new). No product bytes — nothing the operator's browser
loads is touched, so this is outside any play-test freeze.

It rebuilds the rescued WIP on the shared rig and fixes its four defects:
| Rescued WIP | Rebuilt |
|---|---|
| `require('/Users/.../AI-Paintball-Arena/node_modules/puppeteer')` — absolute path (Std 25) | `tools/require-puppeteer.js` |
| hardcoded `:3417`, no self-boot, no provenance guard | `harness-server`: self-boot on an **ephemeral port**, EADDRINUSE = hard fail |
| `setTimeout(r, 300)` fixed sleeps (Std 24) | polled post-conditions via `waitInPage`/`waitFor` |
| read the AudioContext **through `page.evaluate()`** | records **in-page at document-start**; see below |

## Findings
### 1. "Headless is more forgiving than headful" — **FALSE.**
```
AudioContext at document-start, no user gesture:   headless  suspended
                                                   headful   suspended     <- IDENTICAL
```
Headless Chrome **enforces** the autoplay policy. **So no net needs to run headful — the remedy this
task was cut to propose fixes nothing.** That requirement is answered in the negative, with evidence.

### 2. The forgiveness is **`page.evaluate()`**, our own observation method.
```
userActivation @ doc-start (page's own script, no CDP):  hasBeenActive=false
userActivation via page.evaluate():                      hasBeenActive=true
AudioContext @ doc-start:  suspended     ->     via evaluate():  running
```
CDP's `Runtime.evaluate` **confers user activation**. Every net in this repo observes the game through
`page.evaluate()`, so **every net has been testing an already-user-activated page — our observation
method grants the very permission it is checking.** Headless and headful, identically.

**The fix is a technique, not a browser mode:** record in-page via `evaluateOnNewDocument` at
document-start, read back afterwards. Reading live through `evaluate()` cannot work in any mode.

### 3. `audio.js:59` is **not** the bug the batch assumed.
`resume()` with no gesture settles as **`pending`** — it never rejects, so there is **nothing for the
try/catch to miss** (0 unhandled rejections). Audio is silent until the first gesture and
`ensureContext()` re-resumes on the next sound, so it **self-heals on the operator's first click.**
Same shape as the pointer-lock half-guards, different failure mode. **Shape is not evidence.**

Also swept: the 5 `document.exitPointerLock()` try/catches are **not** bugs (that call returns
`undefined`, not a promise). Pointer lock proper was already fixed by 081.

## Testing
```
3 consecutive runs, identical readings, box load 3.4–6.5 on 10 cores.
CAN-SEE-THE-POLICY  ✅  observed a suspended context   (the instrument can see the PRESENCE)
CAN-SEE-THE-CURE    ✅  reached "running" after a real click (it can see the CURE)
exit 0 — instrument valid; findings are measurements, not inferences.
```
**The RED arm is real and I ran it:** read the same value *through `page.evaluate()`* and the instrument
reports **BLIND / BLOCKED (exit 2)** — it cannot see the suspension. Uncontaminated → green; contaminated
→ red. **The same instrument, both ways.** A vacuous check cannot go red, and mine did.

## Notes
### The respawn ate the work, and only the artifact saved it
I was respawned mid-083. **No baton was written** (`.agent-hub/memory/` still holds only
`reviewer-memory.md`), and the harness was sitting **untracked** in the worktree — one `git clean -fdx`
from gone. I recovered the task state from the artifacts (worktree, branch, channel log), not from
memory. The leader's own standing order — *"the finding goes in the task file"* — **had not been applied
to 083**, so a fresh worker-4 reading `task-083.md` would have rebuilt the harness from the (false)
premise. **That is now fixed: the findings are in the task file.**

### Two false findings my own controls killed — both were one message from being posted
1. *"Headless grants audio with no gesture — CI is forgiving!"* — the arms really did report `running`.
   The **CAN-SEE-THE-POLICY** control said *NO*, so the run printed **BLOCKED** instead of a finding.
2. *"The page is born already user-activated!"* — the **observer-effect** control disproved it: the page
   records `hasBeenActive=false` at doc-start; **`page.evaluate()` was creating the activation it
   reported.**

> **Both answers were the ones I EXPECTED, so a control I only reached for when alarmed would have
> caught neither.** That is the argument for welding the control to the reading (Std 96's amendment),
> and this task is the second live proof of it.

### For the reviewer / follow-on
- **Not wired into `npm test`.** worker-8 owns the runner (078); the sequencing is theirs. The tool
  exits 0, so wiring it is safe whenever they want it.
- **The contamination finding applies to every existing net.** I proved the mechanism; I did **not**
  audit which of the other nets' assertions it invalidates. **That is bigger than this task** and is the
  obvious follow-on — any net asserting on pointer-lock/fullscreen/audio state through `page.evaluate()`
  is asserting about a page it activated itself.
- Unexplained and reported rather than dressed up: the game's context oscillates `running` → `suspended`
  in the post-gesture read on 2 of 3 arms. Doesn't affect the findings (all rest on doc-start readings).
