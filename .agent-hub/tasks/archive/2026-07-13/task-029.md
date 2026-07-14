# Task 029: Bug Fix — Mage hero not appearing in hero selection

## Assigned To
Worker-1

## Description
The user reports that the Mage hero is not visible in hero selection. Investigate and fix.

Possible causes:
- Mage hero JSON file may not exist in `heroes/` directory
- Mage may not be listed in any hero registry or loading mechanism
- `loadHeroesFromServer()` or the server's `/api/heroes` endpoint may not be serving it
- The hero select UI may be filtering it out

## Steps
1. Check if `heroes/mage.json` exists. If not, check vision.md for the Mage spec and create it.
2. Check `server.js` `/api/heroes` endpoint to ensure it serves all JSON files from the heroes directory
3. Check `heroes.js` `loadHeroesFromServer()` to see how heroes are loaded
4. Check `heroSelectUI.js` to see if there's any filtering
5. Test that the Mage appears in hero selection after your fix

## Files
- heroes/ directory
- heroes.js
- heroSelectUI.js
- server.js (if relevant)
- vision.md (for Mage spec reference)

## Priority
HIGH

## Dependencies
None
