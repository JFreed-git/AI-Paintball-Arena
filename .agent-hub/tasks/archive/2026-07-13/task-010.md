# Task 010: Hero Editor Ability Display (Read-Only)

## Assigned To
Worker-5

## Context
See plan.md § "Ability Definition Format" for the data schema. The hero editor in the dev workbench shows all hero properties. It should display ability data so developers can see what abilities a hero has. Full editing support comes later — this task is read-only display.

## Description
Add a read-only display section to the hero editor that shows the hero's passive and active ability definitions. This goes in the dev workbench (Electron app), not the game UI.

## Relevant Files
- devHeroEditor.js
- dev.html

## Requirements

### HTML Section (dev.html)
- Add a new collapsible section in the hero editor form, after the existing sections (e.g., after the FP Weapon section)
- Section header: "Abilities" (matching the style of other section headers)
- Content area with id `heroAbilitiesDisplay`

### Display Logic (devHeroEditor.js)
- When a hero is loaded/selected in the editor, populate the abilities display:

#### Passives
- Show a "Passives" sub-header
- List each passive with its ID (e.g., "doubleJump" → "Double Jump")
- If no passives: show "None" in muted text

#### Active Abilities
- Show an "Active Abilities" sub-header
- For each ability, display a small info card/row showing:
  - **Name** (ability.name)
  - **Key** (map ability.key to display: "ability1"→"Q", etc.)
  - **Cooldown** (ability.cooldownMs / 1000 + "s")
  - **Duration** (ability.duration + "ms" if present)
  - **Params** (JSON.stringify of ability.params, displayed as small code text)
- If no abilities: show "None" in muted text

### Update Timing
- Populate when a hero is loaded into the editor (in the existing load/populate function)
- Clear when the editor is reset or a new hero is created

### Styling
- Match existing dev workbench styling (form labels, values, spacing)
- Use inline styles or existing CSS classes — do NOT modify style.css (that's for the game UI)
- If dev.css exists, you may add styles there instead

### Read-Only
- This is display-only. No edit buttons, no input fields for abilities.
- A small note like "(Editing coming soon)" under the section header is fine

### No File Conflicts
- This task ONLY modifies devHeroEditor.js and dev.html
- Do NOT modify abilities.js, heroes.js, style.css, or index.html

## Dependencies
Task 005 (hero ability data exists in hero definitions)
