/**
 * trainingBot.js — Simple patrol bot for training range
 *
 * PURPOSE: Non-combatant bot that patrols predefined paths for target practice.
 * Does not shoot. Uses Player class via composition for mesh, health, hitbox,
 * and physics. Respawns 3 seconds after death at the first patrol waypoint.
 *
 * EXPORTS (window):
 *   TrainingBot — constructor function
 *
 * DEPENDENCIES: player.js (Player), weapon.js (Weapon), physics.js (updateFullPhysics)
 *
 * DESIGN NOTES:
 *   - Ping-pong patrol: walks forward along path, reverses at endpoints.
 *   - Moves at walking speed (3.0 m/s), no sprinting or jumping.
 *   - Health is configurable (default 60), lower than player for quick kills.
 *   - Weapon exists on the Player instance but is never fired.
 *
 * TODO (future):
 *   - Extract base BotEntity class shared with aiOpponent.js
 *   - Configurable patrol speed
 *   - Bot difficulty variants (some bots shoot back with poor aim)
 *   - Bot visual variants (different colors, sizes)
 *   - Non-linear patrol paths (random waypoint selection instead of ping-pong)
 */

(function () {

  function TrainingBot(opts) {
    opts = opts || {};

    this.patrolPath = opts.patrolPath || [];
    this._pathIndex = 0;
    this._pathDirection = 1; // 1 = forward, -1 = backward (ping-pong)

    // Stuck recovery: if cover sits on the straight patrol line, the physics
    // push-out exactly cancels the pure-axis move and the bot grinds in place
    // forever. Detect no-progress and strafe perpendicular to slide around it.
    this._stuckPos = null;
    this._stuckTimer = 0;
    this._avoidTimer = 0;
    this._avoidSign = 1;

    this.arena = opts.arena || null;
    this.alive = true;
    this._respawnTimer = 0;
    this._respawnDelay = 3.0; // seconds

    // Configurable hero and patrol speed (defaults to marksman @ 3.0 m/s)
    this._heroId = opts.heroId || 'marksman';
    this._patrolSpeed = opts.patrolSpeed || 3.0;

    // Create Player instance
    var spawnPos = this.patrolPath.length > 0 ? this.patrolPath[0] : new THREE.Vector3(0, GROUND_Y + EYE_HEIGHT, 0);
    this.player = new Player({
      position: spawnPos.clone(),
      feetY: GROUND_Y,
      walkSpeed: this._patrolSpeed,
      sprintSpeed: this._patrolSpeed,
      radius: window.PLAYER_RADIUS,
      maxHealth: opts.maxHealth || 60,
      color: opts.color || 0xff5555,
      cameraAttached: false,
      weapon: new Weapon()
    });

    // Apply hero for proper model, hitbox, health, and weapon
    if (typeof window.applyHeroToPlayer === 'function') {
      window.applyHeroToPlayer(this.player, this._heroId);
    }
    // Re-apply patrol speed after hero application (applyHeroToPlayer resets speeds)
    this.player.walkSpeed = this._patrolSpeed;
    this.player.sprintSpeed = this._patrolSpeed;

    // Expose player.position directly so lock-on target acquisition can find this bot
    this.position = this.player.position;

    // Copy radius so physics (resolveCollisions3D) works when bot is a grapple target
    this.radius = this.player.radius;
  }

  // Proxy properties needed when bot is used as a grapple target entity
  // (resolveCollisions3D reads feetY/grounded; grapple onTick calls _syncMeshPosition/faceToward)
  Object.defineProperty(TrainingBot.prototype, 'feetY', {
    get: function () { return this.player ? this.player.feetY : GROUND_Y; },
    set: function (v) { if (this.player) this.player.feetY = v; }
  });
  Object.defineProperty(TrainingBot.prototype, 'grounded', {
    get: function () { return this.player ? this.player.grounded : true; }
  });
  TrainingBot.prototype._syncMeshPosition = function () { if (this.player) this.player._syncMeshPosition(); };
  TrainingBot.prototype.faceToward = function (pos) { if (this.player) this.player.faceToward(pos); };

  TrainingBot.prototype.update = function (dt, cameraPos) {
    // Death is driven by the underlying Player: it is damaged directly through the
    // hit-candidate system (Player.takeDamage), NOT through this wrapper — so watch
    // this.player.alive here rather than relying on TrainingBot.takeDamage (which
    // nothing calls). Without this, a killed bot's Player is dead/hidden while the
    // wrapper still thinks it is alive, so it never respawns: an unhittable ghost.
    if (this.alive && this.player && !this.player.alive) {
      this.alive = false;
      this._respawnTimer = this._respawnDelay;
    }

    if (!this.alive) {
      this._respawnTimer -= dt;
      if (this._respawnTimer <= 0) {
        this.respawn();
      }
      return;
    }

    if (this.patrolPath.length < 2) return;

    // Move toward current target waypoint
    var target = this.patrolPath[this._pathIndex];
    var pos = this.player.position;
    var dx = target.x - pos.x;
    var dz = target.z - pos.z;
    var dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < 1.0) {
      // Reached waypoint, advance
      this._pathIndex += this._pathDirection;
      if (this._pathIndex >= this.patrolPath.length) {
        this._pathDirection = -1;
        this._pathIndex = this.patrolPath.length - 2;
      } else if (this._pathIndex < 0) {
        this._pathDirection = 1;
        this._pathIndex = 1;
      }
    }

    // Compute world move direction toward target
    var moveDir = new THREE.Vector3(dx, 0, dz);
    if (moveDir.lengthSq() > 1e-6) moveDir.normalize();

    // Stuck detection: sample progress every 0.5s. If we barely moved while
    // trying to, we're wedged on cover — strafe perpendicular for ~1s to slide
    // around it. Alternate the side each time so a bad guess self-corrects.
    this._stuckTimer += dt;
    if (this._stuckTimer >= 0.5) {
      this._stuckTimer = 0;
      if (this._stuckPos) {
        if (pos.distanceTo(this._stuckPos) < 0.1 && this._avoidTimer <= 0) {
          this._avoidSign = -this._avoidSign;
          this._avoidTimer = 1.0;
        }
        this._stuckPos.copy(pos);
      } else {
        this._stuckPos = pos.clone();
      }
    }
    if (this._avoidTimer > 0) {
      this._avoidTimer -= dt;
      // Strafe mostly sideways (perpendicular dominates the blocked forward dir) so
      // the bot decisively rounds the obstacle instead of grinding along its face.
      var perp = new THREE.Vector3(-moveDir.z, 0, moveDir.x).multiplyScalar(this._avoidSign);
      moveDir.multiplyScalar(0.35).add(perp);
      if (moveDir.lengthSq() > 1e-6) moveDir.normalize();
    }

    // Use physics for movement
    if (this.arena) {
      updateFullPhysics(
        this.player,
        { worldMoveDir: moveDir, sprint: false, jump: false },
        { colliders: this.arena.colliders, solids: this.arena.solids },
        dt
      );
    }

    // Face movement direction
    if (moveDir.lengthSq() > 1e-6) {
      var lookTarget = pos.clone().add(moveDir);
      this.player.faceToward(lookTarget);
    }

    // Sync mesh
    this.player._syncMeshPosition();

  };

  // NOTE: TrainingBot has no takeDamage() — damage is applied to the underlying
  // Player directly via the hit-candidate system, and update() detects the death.
  // A wrapper takeDamage() here would have zero callers and reintroduce the
  // dual-alive-flag divergence that made killed bots into permanent ghosts.

  TrainingBot.prototype.respawn = function () {
    var spawnPos = this.patrolPath.length > 0 ? this.patrolPath[0] : new THREE.Vector3(0, GROUND_Y + EYE_HEIGHT, 0);
    this.player.resetForRound(spawnPos);
    if (typeof window.applyHeroToPlayer === 'function') {
      window.applyHeroToPlayer(this.player, this._heroId);
    }
    // Re-apply patrol speed after hero re-application (applyHeroToPlayer resets speeds)
    this.player.walkSpeed = this._patrolSpeed;
    this.player.sprintSpeed = this._patrolSpeed;
    this.player.setVisible(true);
    this.alive = true;
    this._pathIndex = 0;
    this._pathDirection = 1;
    this._stuckPos = null;
    this._stuckTimer = 0;
    this._avoidTimer = 0;
  };

  TrainingBot.prototype.getHitTarget = function () {
    if (!this.alive) return null;
    return this.player.getHitTarget();
  };

  TrainingBot.prototype.getHitSegments = function () {
    if (!this.alive || !this.player) return [];
    return this.player.getHitSegments();
  };

  TrainingBot.prototype.getBodyCenter = function () {
    return this.player ? this.player.getBodyCenter() : null;
  };

  TrainingBot.prototype.getHeadPosition = function () {
    return this.player ? this.player.getHeadPosition() : null;
  };

  TrainingBot.prototype.destroy = function () {
    if (this.player) {
      this.player.destroy();
      this.player = null;
    }
  };

  window.TrainingBot = TrainingBot;

})();
