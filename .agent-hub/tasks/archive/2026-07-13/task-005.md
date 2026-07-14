# Task 005: Slicer Hero Ability Data

## Assigned To
Worker-5

## Context
See plan.md § "Ability Definition Format" for the data schema. Slicer is the first hero to get abilities: double jump (passive) and dash (active). This task adds the data — the framework and effects are built in other tasks.

## Description
Add passive and active ability definitions to the Slicer hero data. Update both the server-stored JSON file and the built-in fallback data in heroes.js.

## Relevant Files
- heroes/slicer.json (primary — server-loaded hero data)
- heroes.js (built-in fallback data, if Slicer exists in BUILTIN_HEROES)

## Requirements

### Slicer JSON Update (heroes/slicer.json)
- Set the `passives` array to:
  ```json
  [
    { "id": "doubleJump" }
  ]
  ```
- Set the `abilities` array to:
  ```json
  [
    {
      "id": "dash",
      "name": "Dash",
      "key": "ability1",
      "cooldownMs": 4000,
      "duration": 200,
      "params": {
        "speed": 30
      }
    }
  ]
  ```
- These fields should already exist as empty arrays `[]` — just populate them
- Do NOT change any other hero data (weapon stats, hitbox, body parts, etc.)

### Heroes.js Update
- Check if Slicer exists in the `BUILTIN_HEROES` array/object in heroes.js
- If it does, add the same `passives` and `abilities` data as above
- If Slicer is not in BUILTIN_HEROES (only exists as server JSON), skip this step

### Other Heroes
- Do NOT modify any other hero's JSON files
- Other heroes (Marksman, Brawler, Gunner, Sniper) should keep their existing empty `passives: []` and `abilities: []` arrays — they'll get abilities in future tasks

### Data Schema Notes
- `key`: maps to input slot name ("ability1" = Q key, "ability2" = E key, etc.)
- `cooldownMs`: time in milliseconds before ability can be used again after activation
- `duration`: how long the effect lasts in milliseconds (dash is a brief velocity burst)
- `params`: ability-specific tunable parameters (dash speed in this case)
- Passives have no cooldown, duration, or params — just an `id` that game systems check for

## Dependencies
None
