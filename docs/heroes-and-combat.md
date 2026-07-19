# Heroes and Combat Reference

Consult this doc when working on: hero definitions, hitbox segments, body parts, weapon stats, projectile/hitscan firing, damage multipliers, hero selection, the ability system, or the mana system.

## Hero System

Heroes define a character's complete profile: health, movement speeds, jump velocity, segmented hitbox, visual model, color, weapon config, passive abilities, active abilities, and optional mana. All hero stats live in `heroes/<id>.json` — read those files for exact numbers.

### Hero Roster

| Hero | ID | Role | Key Features |
|------|----|------|-------------|
| **Marksman** | `marksman` | Mid-range burst rifle | Scope, burst-fire modifier, Overdrive ability (unlimited ammo) |
| **Brawler** | `brawler` | Close-range shotgun | Iron sights, multi-pellet modifier, Grapple Hook ability |
| **Mage** | `mage` | Ability-focused caster | Mana system, lock-on tracking projectiles, Teleport, Piercing Blast, Meditate, Fire Pool |
| **Slicer** | `slicer` | Melee assassin | Double jump passive, meleeWeapon + ignoreHeadshots modifiers, Dash ability |
| **Drone Pilot** | `dronePilot` | Fortification/remote warfare | Deployable command center with turret & drone control modes, 3D drone flight, roof-contact ammo reload |

Hero JSON files live in `heroes/`. Built-in heroes (marksman, brawler) are seeded by `server.js` on startup if not present. All heroes can be edited via the dev workbench hero editor.

### Global Baseline System

Movement and stamina stats use a **baseline + delta** model. The global baseline is stored in `heroes/_global.json` and includes: walkSpeed, sprintSpeed, jumpVelocity, sprintStamina, staminaDrain, staminaRegen, staminaRegenDelay, healthRegen, healthRegenDelay.

Each hero stores **delta values** and sets `"_usesBaseline": true`. For example, a hero with `walkSpeed: -0.5` means `baseline + (-0.5)` = effective walk speed. This makes relative hero balance immediately visible and allows tuning all heroes at once by adjusting the baseline.

**Resolution flow:**
- `heroes.js` loads the baseline into `window.HERO_BASELINE` at startup (via `loadHeroesFromServer()` or the dev workbench's `loadAllHeroes()`)
- `applyHeroToPlayer()` checks `hero._usesBaseline` — if true, computes `baseline + delta` for each stat; otherwise uses absolute values (backward compat). Initialises `_currentStamina` and `_staminaRegenTimer`
- The `DEFAULT_BASELINE` constant in `heroes.js` provides fallback values if `_global.json` hasn't loaded yet

### Sprint Stamina

Sprinting drains stamina per second. When stamina reaches 0 the player is forced to walk speed. Stamina regenerates after a configurable delay. All stamina values (max, drain rate, regen rate, regen delay) are configurable in `heroes/_global.json` as baselines and as per-hero deltas. The HUD shows a white bar above the health bar that appears while sprinting or while stamina < max.

**Server handling:** `GET /api/heroes` filters `_global` from the hero list so it never appears as a playable hero. `seedBuiltinHeroes()` creates `_global.json` if it doesn't exist.

**Dev workbench:** The hero gallery shows a "Global Baseline" card at the top. Clicking it opens a dedicated editor with baseline inputs and a Hero Impact Preview table. Individual hero hub views show delta values in inputs with effective absolute values displayed alongside.

### Hitbox System

Each hero defines an array of named hitbox segments in their JSON. Segments have a `shape` field and shape-specific dimensions.

**Supported shapes:**

| Shape | Fields | Notes |
|-------|--------|-------|
| `box` (default) | width, height, depth | OBB (oriented bounding box). Rotates with the player's yaw. Segments without a `shape` field default to box. |
| `sphere` | radius | Single radius, centered at offset position |
| `cylinder` | radius, height | Y-axis aligned finite cylinder with flat caps |
| `capsule` | radius, height | Y-axis aligned, height includes hemispherical caps. Enforces `height >= 2*radius`. |

**Common fields (all shapes):** name, shape, offsetX, offsetY, offsetZ, damageMultiplier, isHead.

- Offsets position the segment center relative to the player's feet. Offsets are **rotated by the player's yaw** so off-center hitboxes follow the player's facing direction.
- `damageMultiplier` scales damage on hit (e.g. headshots deal more, legshots deal less)
- `isHead` (boolean, optional) — designates the head segment. Only one segment per hero should have `isHead: true`. Used by lock-on projectile targeting and debug hitbox coloring (always red regardless of segment name). At runtime, `Player._buildHitSegments()` propagates `isHead` from the config and stores a `_headSegment` reference.
- Segments are repositioned each frame in `Player._updateHitboxes()`: reads yaw from `_hitboxYaw`, rotates offsets by yaw, updates center Vector3 for all shapes. After positioning all segments, computes `_bodyCenter` (average of all segment centers) for use by lock-on targeting. `_hitboxYaw` is set by each game mode from the player's camera direction (human players) or by `faceToward()` (AI/bots).
- `Player.getHitSegments()` returns the positioned segments — `testHitSegments()` in `projectiles.js` dispatches by shape to the appropriate ray intersection function
- `Player.getBodyCenter()` returns the computed body center of mass (live Vector3, no allocation)
- `Player.getHeadPosition()` returns the head segment center, or falls back to body center if no head segment is designated
- Ray intersection functions in `projectiles.js`: `rayHitsSphereDetailed()`, `rayHitsCylinder()`, `rayHitsCapsule()`, `rayHitsOBB()`
- `buildCapsuleGeometry()` in `player.js` — Three.js r128 has no CapsuleGeometry, so this uses `LatheGeometry`

### Projectile System

Weapons can fire either visible traveling projectiles or instant hitscan, controlled by the `projectileSpeed` field in the hero's weapon config. The system lives in `projectiles.js`:

- `sharedFireWeapon()` checks `weapon.projectileSpeed`: if > 0, spawns projectile entities; if 0/null, uses instant hitscan
- `spawnProjectile(opts)` creates a live projectile with position, velocity, gravity, damage, and target references
- `updateProjectiles(dt)` advances all projectiles each frame: applies gravity, ray-tests against solids (wall collision) and target segments (hit test), calls `onHit` with `damageMultiplier`
- `clearAllProjectiles()` removes all on round/mode end

**Lock-on projectile tracking:** A weapon's config can include a `lockOn` object with `coneAngle`, `maxRange`, `turnRate`, and `targetHead`. When present, `sharedFireWeapon()` finds the nearest enemy within the cone at fire time (using `getBodyCenter()` for target position) and stores `lockOnTarget` on the projectile. `updateProjectiles()` slerp-blends the projectile's velocity toward the target each frame. Default guidance aims at the target's body center (`getBodyCenter()`); when `targetHead: true`, guidance aims at the head segment center (`getHeadPosition()`). See the Mage's weapon modifiers for an example.

**LAN networking:** Host sends `{o, d, c, s, g}` (origin, direction, color, speed, gravity) for projectile shots, plus lock-on fields `{lt, ltr, lth}` (target player ID, turn rate, target-head flag) when applicable. Client spawns visual-only projectiles with the same tracking behavior. Legacy hitscan format `{o, e, c}` still supported.

### Melee System

Every weapon has melee stats (damage, range, cooldown, swing duration, whether hit multipliers apply). Press `V` to melee attack. Melee performs an instant forward raycast from eye position, tested against target hit segments using the same `testHitSegments()` as projectile/hitscan. The weapon swings forward visually (both first-person and third-person), and the player cannot fire during the swing animation. See `weapon.js` for the melee field defaults.

**Melee weapons (`isMelee`):** Heroes with the `meleeWeapon` modifier (e.g. Slicer) route all attacks through the standard weapon pipeline (`sharedFireWeapon`) as short-range hitscan. Left-click fires the weapon normally (dealing `weapon.damage` at `weapon.maxRange`), and `V`-key also triggers weapon fire. This means weapon modifiers (burstFire, multiPellet, etc.) apply naturally. Tracers and weapon_fire sounds are suppressed for isMelee weapons; the mode code plays `melee_swing` and triggers the swing animation instead. The `ignoreHeadshots` modifier forces all hits to deal base damage (no headshot multiplier).

**First-person melee animation** (`triggerFPMeleeSwing` in `game.js`): 8-keyframe hermite-interpolated animation with distinct wind-up, strike, and recovery phases.

**AI melee:** The AI opponent checks melee range in `_tryShoot()` and routes through `_tryMelee()`. For `isMelee` weapons, `_tryMelee` uses `sharedFireWeapon` (weapon pipeline); for regular weapons, it uses `sharedMeleeAttack` (V-key melee).

**LAN networking:** Host performs hit detection, applies damage, emits `'melee'` event `{playerId, swingMs}` so the client plays the third-person swing animation.

### Scope / ADS

Per-weapon scope config is defined in the hero JSON under `weapon.scope`. Right-click to ADS (unless the hero has an ability bound to `secondaryDown`, e.g., Mage's Piercing Blast). See [`docs/input-and-ui.md`](input-and-ui.md) for the crosshair/ADS system.

## Hit Candidate Registry (`config.js`)

Centralized, mode-agnostic target discovery. Each game mode registers a provider when it starts and unregisters when it stops. Any code that needs hittable entities calls `getAllHitCandidates()` instead of manually iterating mode-specific state.

### API

| Function | Description |
|----------|-------------|
| `window.registerHitCandidateProvider(fn)` | Register a provider callback |
| `window.unregisterHitCandidateProvider(fn)` | Unregister a provider callback |
| `window.getAllHitCandidates(excludeEntity, team)` | Returns all hittable entities from all active providers |

**Provider signature:** `function(excludeEntity, team) → [{ entity, id, team }]`

**Return shape:** Each element has:
- `entity` — the hittable object. Implements `.alive`, `.position`, `.getHitSegments()`, `.takeDamage()`. Optionally `.getBodyCenter()` and `.getHeadPosition()` for lock-on projectile targeting (both `Player` and `TrainingBot` provide these).
- `id` — string for kill attribution. FFA socket ID, or synthetic `"bot_0"` / `"target_3"`.
- `team` — number (0 = no team). Used for TDM teammate filtering.

### Registered Providers

| Mode | File | Entities returned |
|------|------|-------------------|
| Training Range | `modeTraining.js` | Training bots (`TrainingBot`) + static targets |
| FFA / TDM | `modeFFA.js` | All players (human + AI), filtered by team in TDM |
| Drone Pilot (any mode) | `abilities.js` | CC entity + drone entity (registered when CC is built, unregistered on cleanup) |

### Consumers

Abilities (`abilities.js`): grapple hook target acquisition, piercing beam hitscan, fire pool AoE damage, turret/drone weapon firing (`_dpFireBullet`, `_dpFireMissile`). Mode files: melee target lists, weapon fire hit targets, AI target discovery.

### Applying damage — the central combat seam

Actually *applying* a hit (damage + devGodMode guard + kill attribution + lifesteal) has ONE owner in FFA: `window.applyCombatHit(hit)` in `modeFFA.js` (task 108). Weapon/melee/AI damage routes through it, and so do abilities — beam, fire pool and the Drone Pilot's turret/drone bullets go through `_applyAbilityDamage` in `abilities.js`, which calls `applyCombatHit` in a host FFA match and applies damage directly only in the Training Range (which has no match state). This is why the godmode guard and kill-attribution are identical for a gun shot and an ability hit; before, abilities hand-copied `entity.takeDamage()` and silently bypassed the guard. The `applyCombatHit` *signature* is the seam contract — callers only invoke it.

## Ability System (`abilities.js`)

### AbilityManager

Every `Player` instance has an `AbilityManager` (`player.abilityManager`). It handles:

- **Registration**: `registerPassive(def)`, `registerAbility(def)` — called by `applyHeroToPlayer()`
- **Activation**: `activate(abilityId)` — checks cooldown/charges, checks `preventWhileActive` param, dispatches `onActivate` callback, starts cooldown + duration tracking
- **Update**: `update(dt)` — ticks cooldowns (restoring charges when cooldowns finish), ticks active effects (`onTick`), handles `onEnd` on expiry, mana regen
- **Queries**: `isReady(id)`, `isActive(id)`, `getCooldownPercent(id)`, `hasPassive(id)`, `getPassive(id)`
- **HUD**: `getHUDState()` → `[{id, name, key, cooldownPct, isActive, isReady, charges?, maxCharges?}]`
- **Charges**: Abilities can define `maxCharges` in their JSON. Player spawns with max charges; each activation consumes 1 charge. When the cooldown finishes, 1 charge is restored. If still below max, another cooldown starts automatically. `isReady()` returns true when charges > 0.
- **Lifecycle**: `reset()` (between rounds — restores charges to max), `clearAbilities()` (hero switch — calls `onEnd` for all active effects)

### Effect Registry

Effects are registered statically at module load time via `AbilityManager.registerEffect(abilityId, callbacks)`. The callbacks are shared across all AbilityManager instances:

```js
AbilityManager.registerEffect('dash', {
  onActivate(player, params) { ... },  // return false to abort activation
  onTick(player, params, dt) { ... },  // called every frame while active
  onEnd(player, params) { ... }        // called when duration expires or force-ended
});
```

### Registered Effects

All effect implementations are in `abilities.js`. Cooldowns, durations, and params are configured in each hero's JSON — read those files for exact values.

| Effect ID | Hero | Key | Description |
|-----------|------|-----|-------------|
| `dash` | Slicer | Q | Burst of velocity in look direction for a short duration. |
| `grappleHook` | Brawler | RMB | Fires a hook; pulls nearest enemy in aim cone toward caster. Target is stunned during pull (all input blocked, forced to face grappler, camera locked if local). Visual: catenary chain with sag + vibration, 3D hook mesh at target, energy nodes traveling along chain, impact burst on connect. Wall collision resolved on pulled target. |
| `unlimitedAmmo` | Marksman | Q | "Overdrive" — weapon stops consuming ammo for the duration. |
| `teleport` | Mage | Q | Two-phase: Q shows translucent ghost at cursor-targeted destination (updates each frame). Left-click or Q again to confirm and blink. Right-click cancels (no mana cost, clears cooldown). 3D raycast targeting: top surfaces → place on top; side surfaces → upper half on top, lower half beside on ground; no hit → horizontal max-range projection. |
| `piercingBlast` | Mage | RMB | Hold right-click to charge (drains mana). Release to fire hitscan beam. Damage scales with mana spent. Beam is **wall-occluded** (uses the shared `hasBlockingBetween` LOS test — it cannot damage an enemy through a wall) and **non-headshot** (uniform damage, no per-segment multiplier). Target selection lives in `_pbSelectBeamTarget`. Purple charge sphere visual + screen edge tint. |
| `meditate` | Mage | E | Channel to restore mana gradually. Freezes movement and combat via `applyMovementFreezes()`/`applyCombatSuppression()` in `player.js`. Interrupted by damage. Blue ring + light column visual. Uses charge system (see `maxCharges` in mage.json). |
| `firePool` | Mage | F | Two-phase: F shows ghost preview at cursor-targeted ground position. Left-click or F to confirm (consumes mana, spawns pool). Right-click cancels (no mana cost, clears cooldown). Active pool deals DPS to enemies within radius + height. Multiple pools can be active simultaneously — confirmed pools are stored in `player._activeFirePools[]` and ticked by `AbilityManager.update()` independently of the ability effect lifecycle. Transparent cylinder visual shows pool height. |
| `deployCommandCenter` | Drone Pilot | Q | Master ability with multiple phases. **Placement**: ghost preview with green/red validity feedback, range-clamped raycasting, wall overlap detection (handles both Box3 and legacy colliders with rotation-aware AABB). Right-click cancels. **Building**: transparent blue preview mesh, progress timer, movement/combat frozen via `applyMovementFreezes()`/`applyCombatSuppression()`. **Active**: spawns CC mesh (walls, roof, door opening, turret mount) as `DeployableEntity` with wall/roof Box3 colliders and arena solids. Spawns drone on CC roof. CC has togglable door collider, ammo stockpile visuals (bullet crates + missile pods on roof), and regenerating ammo pool. Drone reloads by touching the CC roof (proximity check against rotated footprint). Turret/drone fire via `_dpFireBullet`/`_dpFireMissile` — both filter own CC solids and own CC/drone entities from targets to prevent self-damage. CC destruction cascades to drone cleanup. See `heroes/dronePilot.json` for all param values. |
| `dpEnterExit` | Drone Pilot | E | Enter/exit command center. Body near CC door (~2.5 units) → turret mode (pilot mesh hidden, door closes). Turret/drone → body mode (pilot positioned outside door, door opens). |
| `dpToggleDroneTurret` | Drone Pilot | F | Toggle between turret and drone control. Turret → drone (upward velocity boost). Drone → turret (drone hovers in place). Only works while inside CC. |

### DeployableEntity

`DeployableEntity` (defined in `abilities.js`) is a lightweight hittable entity used for the CC and drone. It implements the same interface as Player for hit testing: `alive`, `position`, `getHitSegments()`, `takeDamage()`, `getBodyCenter()`, `getHeadPosition()`, `_syncMeshPosition()`. Registered with `registerHitCandidateProvider()` so projectiles can hit it.

### Drone Pilot Control Modes

The Drone Pilot has three control modes stored in `player._dpMode`: `'body'` (normal pilot), `'turret'` (camera at CC turret mount, barrel rotates to match look direction), `'drone'` (camera inside drone body, WASD/Space/Shift for 3D flight with acceleration/drag). Drone flight moves through the shared `moveVolumeWithCollisions` primitive in `physics.js` (box/OBB/**cylinder** colliders, substepped), not a hand-rolled push-out — see `docs/physics-and-arenas.md`. In turret/drone mode, `applyCombatSuppression()` zeros normal weapon inputs and `syncCameraWithModeCheck()` skips the default camera sync — the ability's onTick handles both firing and camera positioning directly. In drone mode the drone mesh is made mostly transparent (opacity 0.15) for the pilot's camera view. Left-click fires bullets, right-click fires missiles (both turret and drone). The drone reloads ammo by touching the CC roof — a proximity check tests the drone's bottom against the roof height within the CC's rotated footprint, and transfers available bullets/missiles instantly on contact.

### Registered Passives

Passives are registered via `AbilityManager.registerPassive()` and applied silently — no cooldown, no HUD slot.

| Passive ID | Hero | Description |
|------------|------|-------------|
| `doubleJump` | Slicer | Allows a second jump while airborne. Handled in `physics.js`. |
| `manaRegen` | Mage | Enables passive mana regeneration (configured via the hero's `mana` config). |
| `manaSprint` | Mage | When stamina is depleted, consumes mana to continue sprinting. `params.manaDrainRate` controls mana consumed per second. Shows blue screen edge tint overlay while active. Handled in `physics.js`. |

### Mana System

Heroes can define a `mana` config in their JSON with `maxMana`, `regenRate`, and `regenDelay`. `applyHeroToPlayer()` calls `abilityManager.initMana(manaConfig)` to initialize. Key API:

- `hasMana()`, `getMana()`, `getMaxMana()`
- `consumeMana(n)` — deducts mana, resets regen timer, returns false if insufficient
- `addMana(n)` — capped at max
- `resetManaRegenDelay()` — restart regen delay timer

Mana regens passively at the configured rate, but only after a delay since last consumption. The mana bar HUD is updated via `window.updateManaHUD()`.

**Mana-per-shot:** Weapons with the `manaCostPerShot` weapon modifier have mana checked and consumed by the game mode before firing. This replaces normal ammo for infinite-ammo weapons (`magSize: 0`).

### Hero Ability Config (JSON)

Abilities are defined in the hero JSON under `abilities[]` and `passives[]`:

```json
{
  "passives": [{ "id": "manaRegen" }],
  "abilities": [
    {
      "id": "teleport",
      "name": "Teleport",
      "key": "ability1",
      "cooldownMs": 15000,
      "duration": 60000,
      "params": { "maxRange": 25, "manaCost": 75 }
    }
  ]
}
```

- `key` maps to input actions: `ability1` (Q), `ability2` (E), `ability3` (F), `ability4` (C), `secondaryDown` (RMB)
- `duration` controls how long the effect stays active (0 or absent = instant, no `onTick`/`onEnd`)
- `maxCharges` (optional) — enables the charge system. Player spawns with this many charges; each use consumes 1, each cooldown completion restores 1.
- `params` is passed through to effect callbacks — see each effect's implementation in `abilities.js` for supported params. The `preventWhileActive` param is checked by the AbilityManager itself to block reactivation while the effect duration is still running.

### Weapon Modifiers (`weaponModifiers[]`)

Weapon modifiers are hero-specific behavioral overrides that change how the weapon fires. They are separate from passives and abilities. Modifiers live in the hero JSON under `weaponModifiers[]` and are applied during `applyHeroToPlayer()` via `AbilityManager.applyWeaponModifiers()`.

Each modifier has an `id` and optional `params`. Handlers are registered statically via `AbilityManager.registerWeaponModifier(id, applyFn)` in `abilities.js`.

| Modifier ID | Used By | Description |
|-------------|---------|-------------|
| `meleeOnly` | (Legacy) | Left-click triggers melee swing instead of firing. Sets `weapon.meleeOnly` and `weapon.isMelee`. |
| `meleeWeapon` | Slicer | Weapon fires through the standard weapon pipeline as short-range hitscan. Sets `weapon.isMelee`. |
| `ignoreHeadshots` | Slicer | All hits deal base damage — headshot multipliers are ignored. Sets `weapon.ignoreHeadshots`. |
| `lockOnTracking` | Mage | Projectiles track nearest enemy in aim cone. Sets `weapon.lockOn`. Params: `coneAngle`, `maxRange`, `turnRate`, `targetHead` (boolean — aim at head segment instead of body center). |
| `burstFire` | Marksman | Multiple shots per trigger pull. Sets `weapon.burst`. |
| `manaCostPerShot` | Mage | Gates firing on mana instead of ammo. Sets `weapon.manaCostPerShot`. |
| `multiPellet` | Brawler | Multiple pellets per shot. Sets `weapon.pellets`. |
| `lifestealStacks` | Mage | Hits apply lifesteal stacks to enemies (max `maxStacks`). Each hit heals shooter for `damage * stacks * percentPerStack / 100`. Stacks expire after `timeoutMs`. Visual indicator shown above enemies. Sets `weapon.lifestealStacks`. Runtime logic lives in `weaponModifiers.js` and works in both FFA and Training modes. |

**Backward compat:** `applyHeroToPlayer()` also checks for these properties directly on `hero.weapon` (old JSON format) and applies them if present.

## Weapon System

`weapon.js` defines the `Weapon` class. Read that file for field defaults. Key categories:

**Static stats (set at construction from hero JSON):** cooldownMs, magSize, reloadTimeSec, damage, spreadRad, sprintSpreadRad, maxRange, pellets, projectileSpeed, projectileGravity, splashRadius, manaCostPerShot, lockOn, burst, meleeOnly, isMelee, ignoreHeadshots, scope, modelType, crosshair, tracerColor, fpOffset, fpRotation, and melee stats (meleeDamage, meleeRange, meleeCooldownMs, meleeSwingMs, meleeUseHitMultiplier).

**Mutable state (reset each round):** ammo, reloading, reloadEnd, lastShotTime, lastMeleeTime.

### Hero Application Flow

`applyHeroToPlayer(player, heroId)` from `heroes.js` is the single entry point. It sets: weapon, weapon modifiers, maxHealth, health, movement stats (via baseline + delta), mesh color, weapon model, hitbox segments, bodyParts, abilities, and mana. For camera-attached players, also passes `fpOffset`/`fpRotation` to `setFirstPersonWeapon()`.

### Body Parts System

Each hero can optionally define a `bodyParts` array in their JSON for custom 3D visual models. When present, `player.js` uses `_buildMeshFromBodyParts()` instead of the hardcoded head+torso mesh.

**Supported shapes:** box (width/height/depth), sphere (radius), cylinder (radius/height), capsule (radius/height).

**Fields per part:** name, shape, shape-specific dimensions, offsetX/offsetY/offsetZ, rotationX/rotationY/rotationZ, color (hex string or null → hero color), `linkedTo` (optional reference to hitbox segment name).

## Key Files

| File | Role |
|------|------|
| `weapon.js` | `Weapon` class — static stats + mutable state, `reset()` for round resets |
| `weaponModels.js` | `WEAPON_MODEL_REGISTRY` maps model type keys to builder functions |
| `heroes.js` | Hero registry, `applyHeroToPlayer()`, `loadHeroesFromServer()`, `getHeroById()`, baseline system |
| `abilities.js` | `AbilityManager` — effect registry, cooldowns, activation, mana system, weapon modifiers, all registered effects/passives |
| `heroSelectUI.js` | Card-based hero selection overlay |
| `player.js` | `Player` class — segmented hitbox, body parts mesh, weapon attachment, AbilityManager |
| `projectiles.js` | `sharedFireWeapon()`, projectile spawning/updating, lock-on tracking, ray intersection functions |
| `crosshair.js` | Crosshair styles, spread, scope/ADS system, crosshair customization, ADS-specific crosshair config |
| `hud.js` | HUD updates, ability icon registry, stamina bar, mana bar, enemy health bar on hit |
