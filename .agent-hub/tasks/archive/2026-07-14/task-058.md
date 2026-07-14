# Task 058: Input Ownership — one predicate, one reset, one pointer-lock owner

## Assigned To
worker-4

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it.
- Use `ce-work`. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-4/task-058`

## Context
Your own task-041 Architecture Assessment, and it is the highest-leverage fix in the batch:
**8 of your 12 HIGHs are ONE missing abstraction.** Nothing owns the answer to
"is gameplay input live right now?" — it is scattered across ~8 loose booleans, every overlay
invents its own guard, and there is no single `resetInputState()` (the split-view path HAS one;
the main window just never grew one — that is the entire stuck-keys family).

## Requirements
1. **One predicate.** A single owner of "is gameplay input live?". Every overlay, menu, tick and
   keydown path consults IT — no module invents its own boolean. Delete the loose flags it replaces.
2. **One `resetInputState()`.** Called on blur, overlay open, mode exit, death, round reset. The
   split-view path already has one — take that, don't reinvent it.
3. **One pointer-lock owner.** Today ESC has two owners, which is the root of H6 below.
4. **H6 — VERIFY IN A REAL BROWSER, do not assume.** You flagged it as unproven and you were right
   to. If Chrome consumes the Escape keydown that exits pointer lock, then input.js's
   `toggleSettingsOverlay` branch never fires and the "unlock == ESC" heuristic wins — meaning
   **ESC EJECTS YOU FROM THE MATCH instead of opening settings, and the settings overlay has never
   been reachable in a live match.** Settle it with Chrome, then fix accordingly. If it turns out
   NOT to reproduce, say so plainly — a refuted finding is a real result.
5. **H2 — the FOV setting does not work.** `crosshair.js` hardcodes `_defaultFOV=75` and force-writes
   `camera.fov` from 7 call sites, so setting FOV to 100 snaps you back to 75 on round start.
   `camera.fov` has two owners and no arbiter. Give it one.
6. **H1 — rebinding silently UNBINDS movement.** Rebind Jump→W and `setGlobalKeyBinding` nulls Space
   on the second call, clobbering the moveZ binding the first call just wrote: **Move Forward ends up
   bound to NOTHING** — and menuNavigation:1688 still renders the DEFAULT key, so the UI cheerfully
   says "Move Forward: W". The feature the settings panel is built around corrupts its own storage.
7. **H8 — the HUD lies after any rebind** ("ability1=Q" hardcoded in 5 places).

## Seam
worker-5 (task 057) needs your predicate for the settings-overlay pause. Land the predicate early
and tell them in `#main` — don't let them invent a ninth boolean while waiting.

## Dependencies
None (but 057 depends on your predicate — unblock them first).
