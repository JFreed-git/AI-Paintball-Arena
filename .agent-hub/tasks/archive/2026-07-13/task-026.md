# Task 026: Fix MEDIUM — Dash uses player.mesh (undefined) instead of player._meshGroup

## Assigned To
Worker-2

## Description
In the dash effect's `onActivate` (abilities.js ~line 247), the code checks `player.mesh` to get the AI/remote player's facing direction. But Player class uses `player._meshGroup`, not `player.mesh`. Since `player.mesh` is always undefined, AI Slicer bots always dash in world -Z direction (the fallback).

## Fix
Change the dash effect's `onActivate` in abilities.js:
- Line ~247: Change `} else if (player.mesh) {` to `} else if (player._meshGroup) {`
- Line ~248-251: Change `player.mesh.quaternion` references to `player._meshGroup.quaternion`

Compare with the grapple hook effect (~line 334) which already correctly uses `player._meshGroup`.

## File
- abilities.js — dash effect onActivate, ~line 247

## Severity
MEDIUM

## Dependencies
None
