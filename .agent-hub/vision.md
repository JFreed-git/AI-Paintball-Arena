# Project Vision — AI Paintball Arena

## Identity

A fast-paced, small-scale hero-based arena shooter built with Three.js. Inspired by Overwatch but distinct in its focus: every match is intimate (2-8 players), every hero is viable solo, and the emphasis is on individual skill over team composition. The game targets a casual-but-fair experience — fun to pick up, but competitively balanced with no bugs giving anyone an unfair edge.

This is a personal/hobby project built to professional standards. It will likely stay LAN-only and won't be publicly released, but the code quality and gameplay should reflect a polished, well-crafted product. The "paintball" branding is legacy and not central to the game's identity — a rename would happen if it were ever hosted publicly.

Art style is intentionally simplistic — easy to model and design, but clean and readable in fast gameplay.

## Heroes

- **Quality over quantity.** Each hero should feel distinctly different and fun. New heroes are added when there's a genuinely unique idea, not to hit a number.
- **Solo-viable.** Every hero must work in FFA. No hero should require teammates to be effective.
- **No ultimates (for now).** The rounds-based format makes ultimates a poor fit. This could be revisited later.
- **The hero system should make it easy to add new heroes at any time** without major refactoring.

### Current Hero Plans

| Hero | Weapon Style | Passives | Active Abilities |
|------|-------------|----------|-----------------|
| **Marksman** | Hitscan rifle, burst fire | — | Unlimited ammo (timed duration) |
| **Brawler** | Multi-pellet shotgun | Back shield (hitbox segment with damage absorption) | Grappling hook (pull enemies toward self) |
| **Slicer** | Melee only (no ammo/reload) | Double jump | Dash (velocity burst in look direction) |
| **Sniper** | Hitscan rifle + scope/ADS | — | TBD |
| **Gunner** | Hitscan, movement-dependent spread | Sprint lockout (can't shoot accurately while moving fast) | TBD |
| **Mage** (future) | Lock-on projectiles (low damage, curve toward target) | Passive mana regen (after 2s of not draining) | Teleport (Q, mana), Piercing Blast (right-click charge, mana), Meditate (E, regen mana) |

### The Weapon Problem

The current `Weapon` class is a monolithic "god object" with 20+ stat fields (pellets, meleeOnly, scope, splashRadius, etc.) where each hero only uses a handful. Adding new weapon behaviors means adding fields that pollute every hero. The hero editor shows every field to every hero regardless of relevance (e.g., pellet count for non-shotgun heroes, meleeOnly checkbox for ranged heroes).

**Solution: Composition over configuration.** Strip the Weapon class down to a shared core (ammo, reload, cooldown timing) and make everything else opt-in **weapon traits** — small, self-contained behavior modules.

## Weapon Trait System

### Core (shared by weapons that fire)
Ammo count, magazine size, reload timing, fire rate cooldown, base damage.

### Traits (opt-in per hero)
- `hitscan` — instant raycast firing (Marksman, Brawler, Sniper, Gunner)
- `projectile` — traveling projectile with speed/gravity (future heroes)
- `scope` — ADS with zoom FOV and spread reduction (Sniper only)
- `burst` — multi-shot burst per trigger pull with burst count and delay (Marksman)
- `multiPellet` — multiple pellets per shot with spread cone (Brawler)
- `meleeOnly` — no ranged fire, left-click = melee, skips core ammo/reload entirely (Slicer)
- `movementSpread` — spread scales with movement state (Gunner)
- `lifesteal` — heal on hit (future)
- `chargeShot` — hold to charge, release to fire (future)

Each trait only adds the config fields it needs. The hero editor dynamically shows fields based on which traits are selected. `sharedFireWeapon()` checks which traits are present and dispatches accordingly.

## Ability System — Three-Layer Architecture

### Layer 1 — Weapon Traits (described above)
How the weapon fires. Modify `sharedFireWeapon()` behavior. Configured in hero data, not activated by the player.

### Layer 2 — Passive Abilities
Always-on modifications that hook into existing game systems. No activation input, no cooldown — they change how a system behaves for that hero.

- **Double jump** (Slicer) — hooks into `physics.js`: allows a second jump while airborne
- **Back shield** (Brawler) — adds a hitbox segment on the back with damage reduction/absorption
- **Sprint lockout** (Gunner) — hooks into spread/firing to penalize or block firing while sprinting

Passives are defined in `hero.passives[]` and checked by the relevant system at runtime (e.g., physics checks `hasPassive('doubleJump')` before allowing an air jump).

### Layer 3 — Active Abilities
Triggered by keypress, consume a resource (cooldown or mana), and execute a unique effect. Each ability is its own implementation — no single template.

- **Unlimited ammo** (Marksman) — bypass ammo consumption for N seconds
- **Grappling hook** (Brawler) — fire a hook projectile, on hit: pull target toward Brawler
- **Dash** (Slicer) — burst of velocity in look direction, short cooldown
- **Mage spells** (future) — consume mana from shared pool, cast spell

### Ability Design Principles

Each ability is **hand-coded** because the range of possible mechanics is too broad for a generic creation tool. However, once implemented in code, abilities must be **fully data-driven and editable**:

- **Tunable parameters:** Every ability exposes its key stats for editing (e.g., grappling hook reach, pull distance; dash range, speed; wall climb height). Editable through dev tools, not hardcoded.
- **Cooldowns:** Editable per ability instance, not baked into the implementation.
- **Hero assignment:** Abilities are not permanently tied to a hero. The user controls which hero has which abilities.
- **Copyable and reusable:** An ability can be copied from one hero to another with different parameter values (e.g., a dash with shorter cooldown but shorter range). Each instance has independent parameter values.

This means the architecture separates **ability implementation** (code) from **ability instance** (data: parameters, cooldown, hero link), so instances can be freely created, copied, tweaked, and reassigned.

### Resource Systems
- **Cooldown** (default) — ability goes on cooldown after use, recharges over time
- **Mana** (Mage) — shared pool with slow passive regeneration that begins after 2 seconds of not draining mana. Regen rate editable in hero editor. The E ability provides a large burst of regen at the cost of being locked in place.

### Input & Keybinds
- **Full keybind remapping:** All keys are remappable — movement (WASD), sprint, reload, melee, abilities, and any future inputs. Not just ability keys.
- **Per-hero keybind overrides:** Players can customize keybinds per hero, stored in localStorage.
- **Keybind menu UI:** A visual rebind menu accessible from the in-game settings overlay. Each action shows its current key; clicking it enters "press a key" capture mode.
- **ESC behavior change:** Pressing ESC in-game no longer immediately exits to the main menu. Instead, it opens an in-game settings/pause overlay with keybind settings, crosshair settings, and a "Leave Game" button at the bottom.
- Heroes can have up to 4-5 active abilities, each bound to a slot.
- `input.js` switches from hardcoded `switch` statements to a data-driven keymap lookup.

## HUD Redesign

### Layout
- **Health bar** — large, horizontal bar in the **bottom-left**. Bigger and more prominent than current.
- **Ability slots** — **bottom-right**, row of squares with rounded corners. Each slot shows an icon for the ability.
- **Mana bar** (Mage only) — horizontal blue bar positioned **above** the ability slots. Only visible for heroes that use mana.
- **Ammo display** — remains near the bottom area (exact placement TBD alongside the new layout).

### Ability Cooldown Visual
When an ability is activated and goes on cooldown:
1. The ability square **grays out** (semi-transparent dark overlay).
2. A **fill line starts at the bottom** and moves upward, restoring the square to full color as it rises.
3. Everything **below** the line is fully visible (original color/icon); everything above is still grayed.
4. The fill line reaches the top of the square at the **exact moment** the cooldown completes — the fill animation duration is synced to the ability's cooldown timer.
5. When fully filled (cooldown complete), the square returns to its normal ready state.

### Hero-Specific HUD Elements
- **Mage:** Blue mana bar above ability slots. Drains visually when abilities consume mana, fills during passive regen and Meditate channel.
- **Gunner:** Potential movement/spread indicator (TBD).
- Other heroes may add hero-specific HUD elements as abilities are implemented.

## Crosshair Customization

Full crosshair editor accessible from the in-game settings overlay. Per-hero customizable — each hero can have its own crosshair settings saved in localStorage.

### Configurable Properties
- **Style:** cross, circle, dot, or combinations
- **Color:** full color picker (any CSS color)
- **Size/length:** crosshair bar length
- **Thickness:** crosshair bar width
- **Gap:** distance from center (inner gap)
- **Center dot:** on/off, with size control
- **Opacity:** overall crosshair transparency
- **Outline:** optional dark outline for visibility on bright backgrounds

### Per-Hero Storage
Each hero's crosshair config is stored independently in localStorage. When switching heroes, the crosshair automatically updates to that hero's saved settings (or falls back to the weapon's default crosshair if no custom settings exist).

## Mage Hero — Full Spec

### Identity
A mid-range ability caster who trades raw weapon damage for utility and burst potential. The Mage is resource-managed rather than cooldown-managed — mana is the limiting factor, and smart mana economy is the skill expression.

### Resource: Mana
- **Shared mana pool** across all abilities. Displayed as a horizontal blue bar above the ability slots.
- **Passive regeneration** kicks in after **2 seconds** of not draining mana (no abilities used, no charging). Regen rate is editable in the hero editor.
- **Drain stops regen:** Any mana-consuming action (teleport, charging piercing blast, etc.) resets the 2-second regen delay timer.
- **All mana stats editable** in the hero editor: max mana, regen rate, regen delay, per-ability costs.

### Primary Fire (Left-Click): Lock-On Projectiles
- Low-damage projectiles that fire as standard projectiles.
- If the Mage's crosshair is **close enough to an enemy** at the moment of firing, the projectile gains **lock-on** and **curves mid-flight** toward that target.
- **Lock-on range is short** — the crosshair must be near the target, not across the map. Exact distance TBD based on game scale (editable in hero editor).
- If no enemy is near the crosshair, projectiles fly straight (no homing).
- Does **not** consume mana — this is the Mage's free sustained damage.
- Low damage per projectile to compensate for the lock-on advantage.

### Q Ability: Teleport
- **Costs mana.** On activation, enters targeting mode:
  - A **preview marker** appears at the destination — wherever the Mage is looking, up to **max range** (editable).
  - The preview **snaps slightly to the tops of blocks/surfaces** so the Mage can teleport across small gaps without falling short.
  - No minimum range — can teleport 1 meter or the full max distance.
- **Left-click to confirm** the teleport, **right-click to cancel** (refunds mana).
- Instant blink on confirm — no travel time.
- Editable stats: max range, mana cost, cooldown (if any, in addition to mana cost), snap tolerance.

### Right-Click: Piercing Blast (Charge)
- **Replaces ADS/scope** for the Mage — right-click is not aim-down-sights, it's this ability.
- **Hold right-click to charge.** Mana drains continuously while charging.
- **Release to fire** a hitscan ray that **pierces through multiple enemies**, damaging all in its path.
- **Damage scales with mana invested** — the longer the charge (more mana consumed), the more damage the blast deals.
- If the Mage runs out of mana while charging, the blast auto-fires at whatever charge level was reached.
- Editable stats: mana drain rate, damage-per-mana ratio, max charge time/damage cap, beam range.

### E Ability: Meditate (Channel)
- On activation, the Mage is **locked in place** for **5 seconds** (cannot move, look, or fire).
- Over the channel duration, regenerates **half of max mana**.
- **Interruptible** — taking damage could cancel the channel (TBD: does damage cancel it, or does the Mage commit fully?).
- High-risk, high-reward: standing still for 5 seconds in an arena shooter is dangerous.
- Editable stats: channel duration, mana restored (as fraction of max), whether damage interrupts.

### AI Behavior (Mage Bots)
- **Primary fire:** AI aims near targets to trigger lock-on; doesn't need perfect aim.
- **Teleport:** AI uses to reposition when low health or to take high ground. Evaluates destinations for safety.
- **Piercing Blast:** AI charges when it has a clear line through multiple enemies, or fully charges for single high-value shots. Releases early if taking damage.
- **Meditate:** AI uses when safe (no enemies in line of sight, behind cover) and mana is low. Cancels/avoids if enemies are nearby.

## Game Modes

### Free-For-All (FFA)
The primary mode. Up to 8 players (humans + AI bots). Last-man-standing or first-to-X-kills, configurable by the host.

### Team Modes
- **Capture the Flag:** Host chooses single-flag or multi-flag rounds.
- **Capture Point:** Standard point control.
- **Team sizes:** 2-3 per team max. No payload mode.

### Round System
- All modes are rounds-based. Host controls the number of rounds.
- In modes with respawns, players can switch heroes when they respawn.

### Lobby & Match Setup
- **Unified lobby** — AI is no longer a separate game mode. The host creates a match, selects a map and mode, and sees who's connected.
- **"Fill with AI" button:** Host can fill empty slots with bots, choosing each bot's hero and difficulty level.
- **Flexible start:** Host can start with fewer players than the map supports.
- **Map/mode selector:** Each map is labeled with its supported player count and compatible game modes.

## AI Opponents

- AI is the **primary playtester** — the developer rarely has other human testers. Bots must be fully functional to test hero abilities and balance.
- **Ability awareness (critical):** AI state machine must know its hero's abilities — cooldowns, ranges, conditions for use. Each ability type gets an AI usage heuristic (e.g., "use dash to close distance," "use grapple when target is in range and fleeing," "use unlimited ammo when multiple enemies visible").
- **Per-hero AI profiles:** Beyond the 3 generic playstyles, heroes can define AI hints for how bots should use their abilities.
- **Pathing upgrade needed:** AI currently can't navigate verticality (runs in circles below elevated players). The A* pathfinding needs 3D waypoint support or navmesh-like vertical transitions (ramps, jumps). This becomes more urgent as movement abilities (Slicer dash/double jump) enter the game.
- **Major upgrade needed:** AI must support playing as any hero (not just a default), navigate complex terrain (ramps, elevation), and work in FFA/team formats beyond 1v1.
- Difficulty levels should be selectable per bot in the lobby.

## Maps

- Maps declare supported player count and compatible game modes.
- The map editor needs significant work to support larger maps (6-8 player arenas).
- Map spawns need testing and likely fixes — currently untestable without the lobby/FFA infrastructure.
- Typical target: 4-player maps as the standard, with some 6-8 player maps for larger FFA matches.

## Dev Tools

- The dev workbench (hero editor, audio manager, map editor, menu builder) is an important part of the project and needs continued investment.
- Most dev tools currently have bugs that need fixing (e.g., Hero Editor snap-to-center is broken).
- Tools will need to grow more advanced as the game grows — especially for ability parameter editing and the map editor for larger maps.

## Roadmap (Phased)

### Phase 1: Audit & Stabilize
- Bug-fix pass across the entire codebase (built on shakier early code from a less capable AI model).
- Remove hardcoded elements in hero models — full control should come from the hero data/editor.
- Fix dev tool bugs (Hero Editor snap-to-center, etc.).
- Code quality audit and cleanup.

### Phase 2: FFA & Lobby Infrastructure
- Unified lobby system replacing the separate AI mode.
- Map/mode selector with player-count labels.
- "Fill with AI" with per-bot hero and difficulty selection.
- Host controls: start with fewer players, configure round count and win condition.
- 4-player FFA as the initial target to feel out heroes in real matches.

### Phase 3: AI Overhaul
- AI plays as any hero with hero-appropriate behavior.
- Navigation improvements: ramps, elevation, complex terrain.
- FFA awareness (not just 1v1 logic).
- Multiple difficulty levels that feel meaningfully different.

### Phase 4: Hero Depth & Abilities

**4a. Weapon trait system** — Restructure Weapon class into core + opt-in traits. Update `sharedFireWeapon()` to dispatch by trait. Update hero editor to dynamically show only relevant fields based on selected traits. This unblocks all weapon diversity.

**4b. Active ability framework** — Build the activation pipeline: input capture (ability slots in `getInputState()`), cooldown/resource management, effect dispatch, player integration (`AbilityManager` wired to Player). Add HUD cooldown indicators.

**4c. First abilities (proof of concept)** — Implement Slicer dash + double jump. These are movement-only, simplest to build, and validate the full pipeline (input → activation → effect → cooldown → HUD → AI usage).

**4d. AI ability integration** — Teach bots to evaluate and use abilities. Per-hero AI heuristics for ability usage.

**4e. HUD redesign** — Move health bar to bottom-left (larger). Ability slots to bottom-right with icons and cooldown fill-from-bottom animation. Hero-specific HUD elements (Mage mana bar).

**4f. ESC menu + keybind system** — Change ESC to open in-game settings overlay (not exit game). Build keybind remapping UI with visual rebind menu. Refactor `input.js` from hardcoded switch statements to data-driven keymap. Per-hero keybind storage in localStorage. Add "Leave Game" button to settings overlay.

**4g. Crosshair customization** — Full crosshair editor (style, color, size, thickness, gap, center dot, opacity, outline). Per-hero crosshair settings stored in localStorage. Accessible from in-game settings overlay.

**4h. Hero editor updates** — Dynamic trait/ability UI in the dev workbench. Ability parameter editing, cooldown tuning, hero assignment.

**4i. Remaining hero abilities** — Marksman burst fire + unlimited ammo, Brawler grapple + back shield, Sniper scope/ADS, Gunner movement-spread.

**4j. Mage hero** — Mana resource system (pool, passive regen with 2s delay, per-ability costs). Lock-on curving projectiles (primary fire). Teleport with preview + surface snapping (Q). Piercing blast charge-to-fire with mana-scaled damage (right-click). Meditate channel for mana recovery (E). All stats editable in hero editor. AI heuristics for all Mage abilities.

### Phase 5: Additional Modes & Maps
- Capture the Flag and Capture Point implementations.
- Larger maps for 6-8 player matches.
- Map editor improvements for larger/more complex arenas.

## Out of Scope

- No progression systems, unlockables, or story/lore.
- No online multiplayer or matchmaking — LAN only.
- No payload game mode.
- No large team sizes (max 3 per team).
