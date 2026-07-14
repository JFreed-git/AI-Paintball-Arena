/**
 * tools/coverage.js — the COVERAGE line is EMITTED BY THE RUN, never typed by the author.
 *
 * WHY THIS EXISTS (reviewer's ruling, adopted crew-wide):
 * Every net used to end with a hand-typed line:
 *
 *     console.log('COVERAGE MODES=[ffa] HEROES=[slicer,brawler,mage,dronePilot] ...')
 *
 * That line is a PROMISE about what the test intends to cover. It is not an OBSERVATION of what
 * the test did. It stays true-looking forever — including after the test stops doing it. 071's
 * declaration drifted from its own author's next commit: the net drove `tdm` and declared it
 * didn't. A typed line can drift in EITHER direction, and only one of them is safe:
 *
 *     UNDER-claim  -> the gate flags a hole that doesn't exist. Loud. Someone investigates.
 *     OVER-claim   -> the gate believes coverage that never happened. SILENT. It prints GREEN.
 *
 * A derived line cannot drift, and it has a property the typed one never had: IT CAN GO DOWN.
 * If a hero's start silently fails, the emitted set SHRINKS and the aggregator sees it. The typed
 * line would keep cheerfully claiming all four.
 *
 * ── THE TRAP THIS FILE EXISTS TO AVOID ───────────────────────────────────────────────────────
 * The obvious derivation is `player._heroId`. IT IS ITSELF A TYPED DECLARATION, and it lies:
 *
 *     heroes.js:279   var hero = getHeroById(heroId) || window.HEROES[0] || BUILTIN_HEROES[0];
 *     heroes.js:402   player._heroId = heroId;      <-- the id you ASKED FOR, not the one you GOT
 *
 * Ask for a hero that does not exist and applyHeroToPlayer SILENTLY hands you HEROES[0]'s weapon,
 * stats and abilities — while stamping the player with the id you requested. So a "derived" line
 * built on `_heroId` would over-claim exactly like the header it replaced: it would report a hero
 * that was never instantiated. That is the same defect one layer down, living in game code.
 *
 * So this collector does NOT trust the stamp. It asks the ENGINE'S OWN RESOLVER — getHeroById —
 * whether that id resolves to a real hero, and records the RESOLVED hero's id. When the fallback
 * fires, the id resolves to nothing, NOTHING IS RECORDED, and the line shrinks. Which is the
 * point: the coverage number is the only one in the repo that is allowed to go down by itself.
 *
 * CONTRACT (the seam with worker-8's 070 aggregator):
 *   worker-2 owns the EMIT (this file + the three nets that call it).
 *   worker-8 owns the AGGREGATE (070's runner, which consumes the emitted line).
 * Neither edits the other's side. The runner must read the PRINTED line, never a typed header.
 */

/**
 * Install the page-side collector. Call once, AFTER page.goto(), BEFORE any hero is started.
 * Idempotent: re-installing resets nothing (a reload would, which is correct — a reloaded page
 * has driven nothing).
 */
async function installCoverageCollector(page) {
  await page.evaluate(() => {
    if (window.__cov) return;
    window.__cov = { heroes: [], maps: [] };

    /**
     * Record what the RUN ACTUALLY BUILT. Returns the resolved hero id, or null if nothing was
     * recorded — and null is a real answer, not an error: it means the world does not contain
     * what the net believes it started.
     *
     * NO SILENT GUARD: a caller that gets null must decide loudly. It must never treat "I
     * recorded nothing" as "everything is fine" — that is precisely the failure being fixed.
     */
    window.__covRecord = function (requestedMap) {
      var getState = window.getTrainingRangeState || window.getFFAState;
      var st = getState && getState();
      if (!st) return null;                        // no session at all -> the run drove NOTHING

      // ── THE MAP AXIS IS RECORDED FIRST, AND IT IS NOT GATED ON THE HERO AXIS. ──────────────
      // It used to be. Both axes sat behind `return null` guards for the PLAYER and the HERO, and
      // that was invisible while this file only ever ran against the training range, which stamps
      // a hero on its player at start.
      //
      // MEASURED IN FFA (task 082): the local player EXISTS and its `_heroId` is UNDEFINED — FFA
      // assigns heroes through its own select flow, later. So `getHeroById(undefined)` does not
      // resolve, the hero guard returns null, and this function RECORDED NOTHING AT ALL — no hero
      // AND NO MAP — for every FFA run. Pointed at FFA (which is exactly what 078 does), the
      // collector would have reported MAPS=[] and HEROES=[] and called it a clean, quiet zero.
      //
      // A map standing up is a FACT ABOUT THE ARENA. It does not become less true because nobody
      // has picked a hero yet. Two independent axes must fail independently.
      recordMapAxis(st, requestedMap);

      if (!st.player) return null;                 // no player -> nothing to say about heroes

      // The player's own stamp is the REQUESTED id and cannot be trusted (heroes.js:402).
      // Ask the engine whether that id names a hero that actually exists.
      var requested = st.player._heroId;
      var resolved = window.getHeroById && window.getHeroById(requested);
      if (!resolved || resolved.id !== requested) return null;   // fallback fired -> DO NOT CLAIM

      if (window.__cov.heroes.indexOf(resolved.id) === -1) window.__cov.heroes.push(resolved.id);

      // ── MAPS — and this field took THREE wrong derivations to get right. ───────────────────
      //
      // Attempt 1: `st.mapName`. There is no such field — modeTraining.js:228 passes mapName as an
      //   OPTION into _doStartLocal and nothing ever stores it. Printed MAPS=[] under a green: an
      //   UNDER-claim, which would make worker-8's gate report a map hole that does not exist.
      //
      // Attempt 2: read the scene group's name. Printed MAPS=[paintball-arena] for the TRAINING
      //   RANGE — because the group name is a BUILDER ARTIFACT, not a map identity: mapFormat.js:407
      //   names EVERY json-loaded map 'PaintballArena', whichever map it is.
      //
      // Attempt 3 (and the trap): map 'TrainingRangeArena' -> 'training-range'. THAT NAME ONLY
      //   APPEARS WHEN THE MAP LOAD FAILED. modeTraining.js:233 `_onMapFail` -> startDefault(),
      //   which builds the BUILT-IN arena (arenaTraining.js:20). So the token 'training-range'
      //   would have been printed EXACTLY WHEN training-range DID NOT LOAD. A coverage line that
      //   is most confident precisely when the thing it names is absent.
      //
      // What is actually observable is WHICH BUILDER RAN, and that is the fallback detector:
      //   group 'PaintballArena'    -> the requested map's JSON built the arena. It loaded.
      //   group 'TrainingRangeArena'-> the JSON did NOT load; the built-in default is standing in.
      //
      // So: record the requested map ONLY IF its JSON actually built the arena.
      //
      // ── AND A COVERAGE LINE MAY ONLY EVER CONTAIN REAL PRODUCT VALUES. ──────────────────────
      // My first cut emitted a synthetic token on the fallback path — 'DEFAULT-ARENA-FALLBACK',
      // to make the failure loud. 070's over-claim guard (validate.js) derives the legal map
      // universe from `maps/*.json` and HARD-FAILS any declared value outside it, with:
      //
      //     "declares MAP X, which is not a real map in the product ...
      //      proves the line was AUTHORED, not derived"
      //
      // That guard is RIGHT and my token was WRONG. Worse, its message would have accused me of
      // typing a value I had in fact derived — a true guard firing a false explanation, which is
      // the most expensive kind of red there is. A fabricated token is a fabricated token even
      // when the intent is honest.
      //
      // So the fallback records NOTHING. An absent map is a SHRINK, not a fake name — and shrink
      // is the signal this whole file exists to produce. The LOUDNESS lives where loudness
      // belongs: __startAndWaitForPlayer REFUSES (exit 2) when the requested map did not build
      // the arena, because every assertion after that point would be measuring the wrong arena.
      //
      // ── RESOLVED (task 082). THE GAME NOW SAYS IT. WE NO LONGER GUESS. ─────────────────────
      // Every derivation above failed for the same reason: the scene is a CONSEQUENCE of the
      // load, and a consequence cannot name its cause. mapFormat.js:407 names the group
      // 'PaintballArena' for every json map AND for the built-in default, so `jsonMapBuilt` was
      // never able to answer "which map" — and in FFA it could not even answer "did it load",
      // because the FFA fallback builds through the SAME builder and produces the SAME group
      // name. Pointed at FFA, the old check would have recorded a requested map that 404'd as
      // COVERED — a map that never loaded, reported as tested.
      //
      // modeFFA declares the outcome at the build site, which is the only place that knows it:
      //   st.mapName        what IS STANDING ('__default__' for the built-in; null if no map
      //                     file is standing at all). NEVER a requested-but-absent name.
      //   st.mapLoadFailed  you asked for Tower and are playing on something else.
      //
      // We record what STOOD UP, not what was asked for. Those are the same string on the happy
      // path and different strings on exactly the path that used to lie.
      //
      // HARD FAILURE, NOT A SILENT GUARD: a state with no mapName field at all means the game is
      // older than 082 (or the declaration was deleted). We must not silently fall back to the
      // scene-group guess — that would quietly restore the bug while printing green. Record
      // nothing, and let __startAndWaitForPlayer refuse.
      return resolved.id;
    };

    /**
     * Record the MAP axis from the game's own declaration. Called before any hero logic and
     * independently of it — see __covRecord.
     */
    function recordMapAxis(st, requestedMap) {
      var declared = Object.prototype.hasOwnProperty.call(st, 'mapName');
      window.__cov.mapDeclarationMissing = !declared;
      window.__cov.mapLoadFailed = declared ? !!st.mapLoadFailed : true;
      var standing = declared ? st.mapName : null;
      if (standing && window.__cov.maps.indexOf(standing) === -1) {
        window.__cov.maps.push(standing);
      }
      // requestedMap is now only a cross-check: if the caller says it drove Tower and the game
      // says Tower is not standing, the run measured the wrong arena and the caller must refuse.
      window.__cov.mapMismatch = !!(requestedMap && standing && requestedMap !== standing);
    }

    /**
     * Start the range and WAIT FOR THE PLAYER — then record what was actually built.
     *
     * This lives HERE, next to the collector, because the two are inseparable: you cannot record
     * a start you did not confirm. Two of the three nets used to do this instead:
     *
     *     window.startTrainingRange({_heroId: 'mage'}); await sleep(600);
     *
     * A fixed sleep is a bet on the machine. On a loaded box 600ms is not enough, st.player is
     * still null, and the next line throws — a RED with nothing to say about the code under test,
     * on harnesses whose entire evidence currency IS the red. Wait on the THING, not the clock.
     */
    window.__startAndWaitForPlayer = async function (heroId, timeoutMs) {
      window.startTrainingRange({ _heroId: heroId });
      var deadline = performance.now() + (timeoutMs || 120000);
      while (performance.now() < deadline) {
        var st = window.getTrainingRangeState && window.getTrainingRangeState();
        if (st && st.player && st.player.abilityManager) {
          var recorded = window.__covRecord('training-range');
          if (window.__cov.mapDeclarationMissing) {
            // The game did not DECLARE which map is standing (task 082's `state.mapName`). We
            // will not guess it from the scene — that guess is the bug 082 deleted, and reviving
            // it here would print a confident green about an arena nobody identified.
            throw new Error('INFRASTRUCTURE (not an assertion): the game state carries no ' +
              'mapName field. modeFFA declares it at every arena build site (task 082); a state ' +
              'without it means the declaration was removed or this build predates it. Refusing ' +
              'to fall back to guessing the map from the scene group — that guess recorded maps ' +
              'that never loaded.');
          }
          if (window.__cov.mapMismatch) {
            // The game says a DIFFERENT map is standing than the one this net asked for. Not a
            // load failure (something did stand up) — a disagreement, and every check below
            // would be measuring an arena the net did not choose.
            throw new Error('INFRASTRUCTURE (not an assertion): asked for map "training-range" ' +
              'and the game reports "' + window.__cov.maps.join(',') + '" standing. The checks ' +
              'below would run against a map this net did not select.');
          }
          if (window.__cov.mapLoadFailed) {
            // The requested map's JSON did NOT build the arena — modeTraining's _onMapFail stood
            // the built-in default up instead. Every check below would be measuring a DIFFERENT
            // ARENA than the one named. That is a precondition, and a precondition is an assertion
            // (Standard 16): refuse. Loudly, and as infrastructure — the game is not wrong, the
            // map did not load.
            throw new Error('INFRASTRUCTURE (not an assertion): the requested map did not build ' +
              'the arena — modeTraining._onMapFail fell back to the built-in default. The checks ' +
              'below would run against the wrong arena.');
          }
          if (recorded !== heroId) {
            // The range handed back a DIFFERENT HERO than we asked for, and said nothing. Every
            // assertion below would now be testing the wrong hero — a dash test on a marksman.
            // The precondition IS an assertion (Standard 16): refuse rather than produce a green
            // about a hero that was never instantiated.
            throw new Error('INFRASTRUCTURE (not an assertion): asked the training range for ' +
              'hero "' + heroId + '" and it produced "' + recorded + '". applyHeroToPlayer ' +
              '(heroes.js:279) falls back to HEROES[0] when an id does not resolve, and stamps ' +
              'the REQUESTED id anyway (heroes.js:402). The checks below would silently test the ' +
              'wrong hero.');
          }
          return st;
        }
        await new Promise(function (r) { setTimeout(r, 25); });
      }
      throw new Error('INFRASTRUCTURE (not an assertion): training range never produced a player ' +
        'entity for hero "' + heroId + '" within ' + (timeoutMs || 120000) + 'ms. This is a ' +
        'load/startup failure, NOT the code under test failing.');
    };
  });
}

/**
 * Read the collected sets back out and print the COVERAGE line.
 *
 * `net` — the list of BEHAVIOURS this harness asserts. This one stays authored, and honestly so:
 * it names what the assertions MEAN, which no runtime value can derive. It is a label, not a
 * measurement, and it makes no claim the run could contradict.
 *
 * MODES=[ffa] is derived from state.mode, NOT typed. The Training Range is not a mode — it is a
 * local FFA session with practice targets bolted on (startTrainingRange -> startLocalFFA), and
 * state.mode resolves to 'ffa'. ROLES is derived from whether a socket was ever opened.
 *
 * Call ONLY after a verdict is reached. A net that was BLOCKED (exit 2) never asked its questions
 * and must declare NOTHING — claiming coverage you did not achieve is the same lie as a green that
 * tested nothing, in a nicer hat.
 */
/**
 * TWO CALLS, NOT ONE — and the reason is a bug this file already caused.
 *
 * The first version did the page-read and the print together, at the verdict. But every net closes
 * the browser BEFORE it prints its verdict, so the read hit a DETACHED FRAME and the harness died
 * with exit 2 — after all 18 checks had passed. A typed console.log needed nothing and survived
 * anywhere; a derived one needs a live page and does not. Deriving a value moves it in time, and
 * that is a real cost, not a free upgrade.
 *
 * So: SNAPSHOT while the page is alive, PRINT at the verdict. The snapshot is also what lets an
 * early-exit path (a failed build precondition) still report what it drove before it gave up.
 */
async function snapshotCoverage(page) {
  return await page.evaluate(() => {
    var getState = window.getTrainingRangeState || window.getFFAState;
    var st = getState && getState();
    return {
      heroes: (window.__cov && window.__cov.heroes) || [],
      maps: (window.__cov && window.__cov.maps) || [],
      mode: (st && st.mode) || null,

      // 🔴 ROLES — AND THIS FIELD IS WHY A DERIVATION NEEDS A CONTROL TOO.
      //
      // The first cut derived this as `!!(st.socket || st.isHost)` and the run printed
      // ROLES=[host]. It is WRONG, and the TYPED line it replaced (ROLES=[]) was RIGHT.
      //
      // `isHost` is a LOCAL-AUTHORITY flag, not a networking role: _doStartLocal (modeFFA.js:3409)
      // sets `state.isHost = true` while opening NO SOCKET AT ALL — it means "I own the
      // simulation", not "I am a network host". So the derivation was an OVER-SENSITIVE oracle:
      // loud, believable, and false. That is the dangerous direction (worker-4's rule) — a blind
      // oracle is silent and you notice; an over-sensitive one is confident and you believe it.
      //
      // The honest question is "did this session get its identity from a SERVER". A local session
      // is stamped `localId === '_local'` by _doStartLocal; a networked host or client gets a
      // socket id. So ask THAT, and let isHost only pick which network role it was.
      localId: (st && st.localId) || null,
      isHost: !!(st && st.isHost)
    };
  });
}

/** Print the COVERAGE line from a snapshot. Call ONLY after a verdict is reached. */
function printCoverage(cov, net) {
  const modes = (cov && cov.mode) ? [cov.mode] : [];
  // A session that never got an id from a server has NO network role. See the note on localId.
  const networked = !!(cov && cov.localId && cov.localId !== '_local');
  const roles = networked ? [cov.isHost ? 'host' : 'client'] : [];
  const heroes = (cov && cov.heroes) || [];
  const maps = (cov && cov.maps) || [];

  console.log(
    'COVERAGE MODES=[' + modes.join(',') + ']' +
    ' ROLES=[' + roles.join(',') + ']' +
    ' HEROES=[' + heroes.join(',') + ']' +
    ' MAPS=[' + maps.join(',') + ']' +
    ' NET=[' + net.join(',') + ']'
  );
  return cov;
}

module.exports = { installCoverageCollector, snapshotCoverage, printCoverage };
