# Task 046: Cross-Cutting System Architecture Review — the whole-project verdict

## Assigned To
worker-5

## Context
Tasks 038-045 each review ONE domain and each ends with an Architecture Assessment of
THAT module. Nobody owns the assessment of the **system as a whole** — and that is the
operator's actual question:

> "The whole code base is probably a massive mess since there are several refactors on
> refactors and buggy code stacked on buggy code."

You just finished task 042 and showed exactly the right instinct there (calling the
half-finished JSON menu-renderer refactor as delete-don't-extend). Do that at
whole-project scale. This is the report the operator will make a rebuild-vs-patch
decision from.

Read `.agent-hub/pinned.md` first. Review-only: no branches, no commits, no fixes.

## Description
Review the project's **structure**, not its features. You are not hunting for the bugs
the other seven workers are already finding — you are characterising the shape of the
codebase and the state of its unfinished refactors.

**You MUST use the `ce-code-review` skill** (`compound-engineering:ce-code-review`),
scoped to cross-module structure rather than any single file.

## Review Focus
1. **The module system itself.** Every file is an IIFE exposing `window.*` globals, and
   cross-module calls go entirely through that namespace. Inventory it: how many globals,
   who writes each, who reads each. Where are the implicit contracts that nothing
   enforces? What breaks if `index.html`'s script order shifts by one line? Is this
   sustainable at 42k lines, or is it the root cause the operator is sensing?
2. **Archaeology — the layers.** Find the abandoned/partial refactors and name each one:
   what was being replaced, what stage it stalled at, which is the live path and which is
   the dead one. Known so far, use as seeds, not as the full list:
   - 3D health bars vs the 2D HUD bar (uncommitted WIP, half-wired — 2D show/tick have
     zero callers but 2D hide is still called)
   - the JSON menu-renderer + drag/drop builder (your task 042 finding)
   - the weapon "god object" that `vision.md` says should have become opt-in traits
   - the unified input pipeline (commit 32ea506)
   For each: is it finished, half-finished, or abandoned? Delete, complete, or revert?
3. **Duplication across domains.** Logic implemented two or three times in different
   modules (mode loops, hero/weapon handling shared between the game and the dev
   workbench, arena building). Name the specific candidates for a shared module.
4. **The god files.** `devHeroEditor.js` (5.3k), `abilities.js` (4.1k), `modeFFA.js`
   (3.4k), `mapEditor.js` (3.3k), `menuNavigation.js` (2.6k). For each: is it big because
   the domain is big, or because several concerns got stapled together?
5. **The one verdict that matters.** Answer plainly, with evidence:
   **is this codebase fundamentally sound and worth patching, or does it need a
   ground-up rebuild — and if the truth is in between, which specific subsystems are
   rotten and which are fine?** The operator is not an expert and is explicitly asking
   for a judgement call, so give one. A blunt, well-evidenced "these three things are
   rotten, the rest is fine" is worth far more than a hedge.

## Output
Write to `.agent-hub/tasks/task-046-result.md`. Structure it as a report the operator
reads top-to-bottom: the verdict FIRST, then the evidence, then a prioritised list of
structural work (what to delete, what to complete, what to leave alone) with rough
effort per item. Then post a summary to `#main` as a `--type message` `--to leader`.

## Dependencies
None — but the other workers' results land in `.agent-hub/tasks/archive/<date>/` as they
finish. Read any that exist when you start; do not wait for them.
