# Task 009 Result: Hero Select Cards Show Abilities

## Status
Complete

## Worker
Worker-2

## Changes Made
- **heroSelectUI.js**: Added ability display to hero selection cards

### Added Functions
| Function | Purpose |
|----------|---------|
| `camelToTitle(str)` | Converts camelCase to Title Case with spaces (e.g., `doubleJump` → `Double Jump`) |
| `buildAbilityHtml(hero)` | Builds HTML string for ability section on hero cards |

### Added Data
| Variable | Purpose |
|----------|---------|
| `_keyLabels` | Maps ability key names to display labels: `ability1→Q, ability2→E, ability3→F, ability4→C` |

### Card Display Format
- **Passives**: Italic, gray (#aaa) text, e.g., *Double Jump*
- **Active abilities**: Cyan (#5cf) text, format: `[Q] Dash (4s CD)`
- **Separator**: Middle dot (·) between items
- **No abilities**: No section rendered (clean card)
- **Compact**: Single div with 11px font, 4px top margin

### Example Output (Slicer)
```
Double Jump · [Q] Dash (4s CD)
```

## Testing
Ran 7 tests via Node.js with browser environment shim:
1. camelToTitle — `doubleJump`→`Double Jump`, `damageResistance`→`Damage Resistance`, `quickReload`→`Quick Reload`
2. No abilities — empty arrays produce empty string
3. Passives only — shows italic gray text
4. Active ability only — shows `[Q] Dash (4s CD)` in cyan
5. Both passive + active — shows separated by middot
6. Missing fields — missing passives/abilities arrays produce empty string
7. Key mapping — `ability2`→`E`, cooldown conversion `8000ms`→`8s`

All tests passed.

## Notes
- All styling is inline (no style.css changes needed, matching existing heroSelectUI.js patterns)
- Only heroSelectUI.js was modified (no file conflicts with other tasks)
- The `buildAbilityHtml` function is defensive — handles missing/empty arrays gracefully
