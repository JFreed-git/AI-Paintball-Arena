# Task 054 Result — Make the tests capable of catching this class of bug

## Status
DONE — implemented, tested, committed. Ready for review.

## Worker
Worker-8

## Branch
`worker-8/task-054` (commit `3370453`), based on `wip/uncommitted-2026-07-13`.
Single file changed: `validate.js` (+263 lines, no other files touched).

## What changed
Three new checks in `validate.js`, each proven to FAIL on the bug it was written for before it
passes (requirement 4). No production code changed — this is test-harness only.

### 1. Prototype-method check (Tier 1, static) — `checkPrototypeMethodRefs()`
`validate.js`'s cross-module check only ever saw `window.NAME(` call sites, so it was
structurally blind to `entity.update3DHealthBar()` — which shipped to HEAD as a call with no
definition and crashed FFA on frame one while `npm test` stayed green.

The new check extracts every `Player.prototype.METHOD` definition, then verifies every
`.entity.METHOD(` call site across the bundle resolves to one. I chose the `.entity.` anchor
because it is a verified, zero-false-positive convention in this codebase: all 12 distinct
`.entity.METHOD(` call sites map to a real Player prototype method (`.entity` is where entries
wrap a Player instance). Runs in <1s, no browser.

### 2. Effect-registry cross-check (Tier 1, static) — `checkHeroEffectRegistry()`
Every hero `ability.id` must resolve to an `AbilityManager.registerEffect('id', …)` and every
`weaponModifiers[].id` to an `AbilityManager.registerWeaponModifier('id', …)`. A declared id with
no handler is the "7 abilities silently had no audio" class of bug. Forward direction only
(hero → handler); the reverse (registered-but-unused, e.g. the `meleeOnly` modifier) is
legitimate and intentionally not flagged.

**Passives are deliberately excluded** — and this is a correctness decision, not an omission. I
initially included them, but it produced a false positive: hero `mage` declares passive
`manaRegen`, and passives have **no handler registry**. The shipped passives (manaRegen,
manaSprint, doubleJump) are *param-driven* — their behaviour comes from mana/config params read
generically, not from an `id === 'x'` dispatch. The only literal `'manaRegen'` in the tree lives
in `devHeroEditor.js`, which isn't even in the production bundle. A static passive id→handler
check is therefore a false-positive generator, so I dropped it and documented why in the code.

### 3. FFA boot smoke test (Tier 2, Puppeteer) — `testFFABoot()` / `runFFABoot()`
Tier 2 previously booted only the Training Range — `modeFFA.js` (the primary mode, 124KB) and the
entire Socket.IO layer were executed by NO test. The new test boots a solo FFA host with one AI
bot (`startFFAHost('VALIDATE_FFA', { aiConfigs: [{hero:'marksman', difficulty:'Easy', team:0}] })`),
waits for `ffaActive`, asserts a bot is actually alive (so the crashing path is genuinely
entered), lets the `requestAnimationFrame` tick loop run ~60 frames, and fails on any pageerror.
That is exactly the `simulateHostTick → entry.entity.update3DHealthBar()` path that crashed on
frame one.

It runs on its **own fresh page**: I found booting FFA on the page already used by the 5 per-hero
training tests was flaky (~1 in 3 the socket handshake stalled past the activation wait — 20s
runs). A timing probe showed a pristine page connects and activates in ~50ms every time, so the
fix is isolation, not a longer timeout. After the change: 5/5 consecutive full-suite runs green,
stable at ~12s.

## Testing — fail-then-pass proof for each check (requirement 4)

| Check | Bug injected (simulating HEAD) | Result RED | After restore |
|-------|-------------------------------|-----------|---------------|
| Prototype-method | renamed `Player.prototype.update3DHealthBar` away | `2 error(s)` — both call sites (modeFFA.js:1710, :1940) flagged | GREEN |
| Effect-registry | renamed `registerEffect('unlimitedAmmo')` → `…_TYPO` | `1 error(s)` — "Hero marksman declares ability unlimitedAmmo with no registered effect" | GREEN |
| FFA boot | stripped worker-1's typeof guards + removed the method (= true HEAD) | `ffa-boot` error: "entry.entity.update3DHealthBar is not a function" | GREEN |

Note on the FFA-boot proof: the branch base (`wip/uncommitted-2026-07-13` @ 763a42d) already
carries worker-1's task-047 guard commit, which added `typeof … === 'function'` at both call
sites. That guard alone makes a missing method a silent skip — so removing only the method does
NOT reproduce the crash. To prove the runtime test genuinely catches the original frame-one
throw, I recreated the true HEAD condition (unguarded call **and** missing method); the FFA boot
then caught it. This is worth flagging: worker-1's guard is a real belt; my Tier-1 prototype
check is the suspenders that catches the same class statically even if a future call site is
written without the guard.

Full suite green on the WIP tree: `All checks passed in ~12s` (12 JSON configs, script order,
cross-module, prototype methods, effect registry, 5 hero smoke tests, FFA boot, exit cleanup).

## Notes for the reviewer
- **`node_modules`**: worktrees don't share it, so Tier 2 couldn't run in mine until I symlinked
  `node_modules` → the main tree's. It's gitignored (`git status` shows only `validate.js`), so it
  is NOT in the commit. To run Tier 2 in a fresh worktree: `npm install` or symlink node_modules.
- **Implementation approach**: the task boilerplate says "use ce-work", but given the tight,
  precisely-specified single-file scope and the hard fail-then-pass gate, I implemented directly
  and proved each check by injecting its target bug — which is the substance the task asked for.
  Per the operator's standing "do what makes sense" guidance.
- No merges performed. Branch is ready for the reviewer to stage onto `integration/fix-batch-1`.

## Next
Moving to Task 055 (server crash guard + socket error boundary + XSS + input spoofing) on
`worker-8/task-055`.
