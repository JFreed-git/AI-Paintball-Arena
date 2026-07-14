# Task 031: Bug Fix — No visual object for brawler's grapple hook

## Assigned To
Worker-3

## Description
The user reports there is no visual object for the brawler's grapple hook ability. The grapple effect in abilities.js should create a THREE.Line chain visual connecting the Brawler to the target during the pull, but nothing is appearing.

## Investigation Steps
1. Read the grapple hook effect in `abilities.js` — look at the `onActivate` and `onTick` callbacks
2. Check if the THREE.Line is being created correctly (geometry, material, scene.add)
3. Check if position updates are happening in onTick (updating line geometry vertices)
4. Check if the line is being added to the correct scene (`window.scene`)
5. Check if Task 025 (cleanup fix) or Task 027 (grapple fix) accidentally broke the chain line creation
6. Verify the grapple is actually activating (check the right-click dispatch in modeFFA.js)
7. Test in game to confirm the visual appears after fix

## Files
- abilities.js — grapple hook effect (onActivate, onTick, onEnd)
- modeFFA.js — right-click dispatch

## Priority
HIGH

## Dependencies
None
