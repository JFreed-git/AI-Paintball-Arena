# Task 023: Code Audit — Game Loop Integration (modeFFA.js, modeTraining.js, aiOpponent.js)

## Assigned To
Worker-3

## Description
Full audit of all game loop integration code added this session. This is the "wiring" layer — where abilities, scope, burst fire, sprint lockout, and HUD updates are connected into the game ticks.

## Files to Audit
- modeFFA.js — Host tick ability updates, input→activation, scope ADS, burst fire, sprint lockout, HUD calls, client tick, resets
- modeTraining.js — Same features in training mode
- aiOpponent.js — AI ability evaluation (_evaluateAbilities), AI burst fire

## Audit Checklist

### modeFFA.js
1. **Ability update**: Is abilityManager.update(dt) called for ALL players (local + AI) each tick?
2. **Input → activation**: Does the ability activation loop correctly iterate getHUDState() and check input keys?
3. **Right-click dispatch**: Is the scope vs grapple check correct? (secondary ability → activate, else → scope ADS)
4. **Scope spread**: Is the spread multiplier correctly applied to firing when ADS?
5. **Burst fire**: Is sharedStartBurst called for burst weapons? Is sharedUpdateBursts called each frame? Are origin/dir functions (not static values) passed?
6. **Sprint lockout**: Does it correctly block fire + melee for heroes with the passive?
7. **Resets**: Is scope/burst state reset on death, round end, hero switch? Are resetScopeADS and sharedClearBursts called at the right times?
8. **Client tick**: Does the client handle scope, burst updates, and HUD correctly?
9. **Tick ordering**: Are abilities updated BEFORE shooting? Is burst update AFTER projectile update?

### modeTraining.js
1. **Parity with FFA**: Does training mode have the same ability update, scope, burst, sprint lockout, and HUD logic?
2. **Player reference**: Is the player object correctly accessed in training mode? (may differ from FFA)
3. **Resets**: Are scope/burst cleared on hero switch and mode exit?

### aiOpponent.js
1. **_evaluateAbilities**: Is it called at the right point in the update cycle?
2. **Dash heuristics**: Are the distance/state checks reasonable for each playstyle?
3. **Guard clauses**: Does it check abilityManager exists before accessing?
4. **AI burst fire**: Does the AI use sharedStartBurst for burst weapons?
5. **Missing abilities**: What happens when an AI plays a hero with no abilities? (should be a no-op)

## Output Format
Write findings to result file. For each issue: file, line (approx), severity (critical/medium/low), suggested fix.

## Dependencies
None
