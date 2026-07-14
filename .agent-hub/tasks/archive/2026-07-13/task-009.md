# Task 009: Hero Select Cards Show Abilities

## Assigned To
Worker-4

## Context
See plan.md § "Ability Definition Format" for the data schema. The hero select UI shows cards with hero weapon stats. It should also show what abilities each hero has so players know what they're picking.

## Description
Update the hero selection overlay to display passive and active ability information on each hero card. Players should see at a glance what abilities a hero has before selecting them.

## Relevant Files
- heroSelectUI.js

## Requirements

### Ability Display on Cards
- In the card building function (where weapon stats like Damage, Fire Rate, Mag are rendered), add an **Abilities section** after the existing weapon stats
- For each hero, check `hero.passives` and `hero.abilities` arrays

### Passive Display
- If `hero.passives` exists and has entries, show them:
  - Label: "Passives:" (or just list them inline)
  - For each passive, display its `id` in a human-readable format:
    - `doubleJump` → "Double Jump"
    - Convert camelCase to Title Case with spaces
  - Style: smaller text, italic or muted color to distinguish from active abilities

### Active Ability Display
- If `hero.abilities` exists and has entries, show them:
  - For each ability, display:
    - Name (from `ability.name`, e.g., "Dash")
    - Key binding label (map `ability.key`: "ability1"→"Q", "ability2"→"E", "ability3"→"F", "ability4"→"C")
    - Cooldown in seconds (from `ability.cooldownMs / 1000`, e.g., "4s CD")
  - Format like: `[Q] Dash (4s CD)`
  - Style: small text, slightly highlighted color

### No Abilities
- If both arrays are empty (or missing), don't show an abilities section at all — keep the card clean for heroes without abilities yet

### Style
- Keep consistent with existing card styling (font sizes, colors, spacing)
- Abilities section should not make cards too tall — keep it compact (1-2 lines max)

### No File Conflicts
- This task ONLY modifies heroSelectUI.js
- Do NOT modify style.css, index.html, or any other file — all styling should be inline on the DOM elements (matching the existing pattern in heroSelectUI.js)

## Dependencies
Task 005 (hero ability data exists in hero definitions)
