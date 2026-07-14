# Task 008: AI Ability Awareness

## Assigned To
Worker-3

## Context
See plan.md for the full architecture. AI bots need to intelligently use abilities when playing as heroes that have them. The AI state machine (7 states) needs to evaluate ability usage as part of its decision-making.

## Description
Add ability usage logic to the AI opponent system. When an AI bot plays as a hero with active abilities, it should use them based on context-appropriate heuristics. For Slicer's dash, the AI should use it to close distance to targets or escape when low on health.

## Relevant Files
- aiOpponent.js

## Requirements

### Ability Check Integration
- In the AI's `update(dt, ctx)` method (or wherever per-frame decisions are made), add an ability evaluation step
- Check if `this.player.abilityManager` exists before accessing it
- For each registered ability, check if it's ready via `this.player.abilityManager.isReady(abilityId)`

### Dash Usage Heuristics
- Add a method `_evaluateAbilities(dt)` (or similar) called during the AI update:
  - **Dash to close distance** (ENGAGE state): If target is between 8-20m away and ability 'dash' is ready, activate it to close the gap. Face the target first.
  - **Dash to escape** (SEEK_COVER state): If health is below cover threshold and 'dash' is ready, dash toward the nearest cover position
  - **Dash on spawn rush** (SPAWN_RUSH state): Use dash to reach mid-map faster at round start
- Activate via: `this.player.abilityManager.activate('dash')`

### Playstyle Modifiers
- **Aggressive** playstyle: Use dash more often (whenever ready and target in range)
- **Defensive** playstyle: Save dash for escaping (only use when health < 50%)
- **Melee** playstyle: Always dash toward target when ready (close gap for melee)
- **Balanced**: Use dash both offensively and defensively based on health

### Double Jump Usage
- Double jump is a passive — the AI doesn't need to "activate" it
- However, the AI jump logic should benefit naturally: when the AI decides to jump (e.g., during combat strafing), the physics system will allow a second jump automatically
- No special AI code needed for double jump

### Guard Clauses
- All ability code must be guarded: `if (this.player.abilityManager && this.player.abilityManager.isReady('dash'))`
- If the hero has no abilities, the evaluation should be a no-op (empty abilities array)
- Don't crash if abilityManager is not yet wired (graceful degradation)

### No File Conflicts
- This task ONLY modifies aiOpponent.js
- Do NOT modify abilities.js, player.js, or any other file

## Dependencies
Task 002 (AbilityManager API), Task 005 (hero ability data)
