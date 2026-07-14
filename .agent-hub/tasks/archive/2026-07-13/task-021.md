# Task 021: Code Audit — Ability System (abilities.js, heroes/*.json, heroes.js)

## Assigned To
Worker-1

## Description
Full audit of all ability system code added this session. Check for bugs, logic errors, missing edge cases, style inconsistencies, and potential crashes.

## Files to Audit
- abilities.js — AbilityManager class + all registered effects (dash, grappleHook, unlimitedAmmo)
- heroes/slicer.json — passives and abilities data
- heroes/brawler.json — grapple ability data
- heroes/marksman.json — burst config + unlimited ammo ability
- heroes/gunner.json — sprint lockout passive
- heroes.js — applyHeroToPlayer ability wiring

## Audit Checklist
1. **AbilityManager API completeness**: Does every method (registerPassive, registerAbility, clearAbilities, hasPassive, isReady, isActive, getCooldownPercent, activate, update, getHUDState, reset) work correctly?
2. **Effect registry**: Does registerEffect correctly store callbacks? Are they invoked at the right times?
3. **Dash effect**: Does onActivate get direction correctly for both local player and AI? Does onTick move position correctly? Does onEnd clean up?
4. **Grapple hook effect**: Does target finding work (raycast, cone angle check)? Does pull mechanic work (move target toward brawler)? Does chain line visual get created/updated/cleaned up? What happens if target dies during pull?
5. **Unlimited ammo effect**: Does ammo stay full during active? Does ammo restore correctly on end? Does it interact correctly with burst fire?
6. **Hero JSON data**: Are all ability definitions valid? Do they have all required fields (id, name, key, cooldownMs, duration, params)?
7. **applyHeroToPlayer**: Does it correctly clear old abilities and register new ones? Is it guarded for missing abilityManager?
8. **Potential crashes**: Any unchecked null/undefined access? Missing guards?

## Output Format
Write your findings to the result file. For each issue found, specify: file, line (approximate), severity (critical/medium/low), and a suggested fix. If no issues found in a section, say so.

## Dependencies
None
