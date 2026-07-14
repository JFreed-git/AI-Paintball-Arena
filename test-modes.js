/**
 * test-modes.js — FFA end-to-end: boot -> hero select -> live round -> shoot -> the loop keeps running.
 *
 * ⚠️ WHAT THIS FILE USED TO BE, because the next person deserves to know why it was rewritten (task 078).
 *
 * It was a HUMAN DEBUGGING SCRIPT wearing a test's clothes, and task 078 was about to wire it into
 * `npm test` as a gate. It could not have failed:
 *
 *   1. NO EXIT CODE, ANYWHERE. It recorded failures, printed "3 TEST(S) FAILED", and exited 0. The
 *      runner trusts the exit code ONLY — so it would have been GREEN FOREVER, no matter what broke.
 *      Its `catch` swallowed a FATAL ERROR and exited 0 too.
 *   2. `headless: false` + `--window-size=1280,900` + "keep browser open briefly so user can see"
 *      (a sleep(3000) at the end) — it opened a WINDOW and waited for a person to look at it.
 *   3. THE WEAK ASSERTION THIS WHOLE BATCH EXISTS TO KILL:  `if (ts2 > ts1) pass('FFA: No freeze')`.
 *      A DEAD loop still gets one final frame in (+17ms), which satisfies "after > before". It passes
 *      on a frozen game. That is the precise false-pass worker-1 had already found and fixed in
 *      test-ffa-lifecycle — and it was still sitting here, unexecuted, for months.
 *   4. PASS-ANYWAY CHECKS: `botCount >= 1` printed PASS with the detail "1 bot(s) found (expected 2)".
 *      Hero-select-not-open printed PASS "not blocking". A check that passes either way is not a check
 *      (Standard 10: can this pass if the subsystem did nothing at all?).
 *   5. It talked to the SHARED :3000 — so it could silently grade another agent's tree.
 *
 * Every assertion below can now go RED, and each one is checked against DATA, not against a label.
 *
 * Usage: /opt/homebrew/bin/node test-modes.js        (self-boots an ephemeral server)
 *        TEST_URL=... PORT=... node test-modes.js    (the runner hands us its own server)
 */

const puppeteer = require('puppeteer');
// The ONE shared harness — ephemeral boot, the rAF shim, the corpse gate, and a REAL hero-select click.
// Nobody re-implements the boot: five hand-copied boot blocks is how a dead game loop hid under three
// nets at once.
const {
  findFreePort, startServer, launchGameBrowser, newGamePage, assertGameLoopAlive, armFFARound,
} = require('./tests/harness-server');

const RESULTS = [];
let serverChild = null;
process.on('exit', () => { if (serverChild) { try { serverChild.kill('SIGKILL'); } catch (e) {} } });

function log(msg) { console.log(`[${new Date().toISOString().slice(11, 23)}] ${msg}`); }
function pass(t, d) { RESULTS.push({ t, ok: true }); log(`  PASS: ${t}${d ? ' — ' + d : ''}`); }
function fail(t, d) { RESULTS.push({ t, ok: false }); log(`  FAIL: ${t}${d ? ' — ' + d : ''}`); }
function check(c, t, d) { c ? pass(t, d) : fail(t, d); }

const BOTS = [
  { hero: 'marksman', difficulty: 'Easy' },
  { hero: 'brawler', difficulty: 'Easy' },
];

async function main() {
  let PORT;
  if (process.env.TEST_URL) {
    PORT = Number(process.env.PORT) || Number((process.env.TEST_URL.match(/:(\d+)/) || [])[1]);
    log('Using the runner-supplied server on :' + PORT);
  } else {
    PORT = await findFreePort();
    serverChild = await startServer(PORT);
    log('Self-booted a server on an ephemeral :' + PORT + ' (never :3000 — that port is shared by every worktree)');
  }

  const { browser, needsShim } = await launchGameBrowser(puppeteer, { timeoutMs: 120000 });
  const { page, errors: pageErrors } = await newGamePage(browser, PORT, { shim: needsShim });

  // THE CORPSE GATE. Every verdict below rides on the host tick. Refuse to grade a game we cannot watch
  // run: BLOCKED (exit 2), never a RED against code that was never allowed to execute a frame.
  const loop = await assertGameLoopAlive(page, { needsGameLoop: true });
  log(`Game loop ALIVE: ${loop.frames} frames / 500ms` + (needsShim ? '  [timer-backed shim — degraded]' : '  [real compositor]'));

  // ── Boot an FFA host with two bots ──────────────────────────────────────────────────────────────
  const started = await page.evaluate((bots) => {
    try {
      window.startFFAHost('test-modes', {
        killLimit: 5,
        aiConfigs: bots.map((b) => ({ heroId: b.hero, difficulty: b.difficulty })),
      }, null);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  }, BOTS);
  check(started.ok, 'FFA: startFFAHost did not throw', started.ok ? 'host session created' : started.error);
  if (!started.ok) return finish(browser, pageErrors);

  // POLL, never sleep. This was `await sleep(3000)  // Wait 3 seconds, then check state`.
  // The precondition is satisfiable by BROKEN code (Standard 29): players are created and positioned
  // ATOMICALLY, so even a totally broken allocator produces the entries — it just stacks them. The bug
  // therefore cannot prevent this poll from succeeding, and cannot launder itself into an exit-2.
  await page.waitForFunction(
    (want) => {
      const s = window.getFFAState && window.getFFAState();
      if (!s || !s.players) return false;
      return Object.keys(s.players).length >= want + 1;   // the bots + the local player
    },
    { polling: 100, timeout: 60000 },   // explicit polling: the default is 'raf', which never fires here
    BOTS.length
  );

  const st = await page.evaluate(() => {
    const s = window.getFFAState();
    const ids = Object.keys(s.players);
    const local = s.localId ? s.players[s.localId] : null;
    return {
      localId: s.localId || null,
      localHasEntity: !!(local && local.entity),
      botCount: ids.filter((id) => id !== s.localId && s.players[id] && s.players[id].isAI).length,
      lastTs: s.lastTs,
    };
  });

  check(!!st.localId, 'FFA: local player has an id', st.localId || 'localId is null');
  check(st.localHasEntity, 'FFA: local player has an entity', st.localHasEntity ? 'entity present' : 'entity missing');
  // EXACTLY the bots we asked for. The old check passed on 1 bot while printing "(expected 2)" — a check
  // that passes while failing its own expectation is not a check.
  check(st.botCount === BOTS.length, 'FFA: every configured bot was created',
    `${st.botCount} bot(s); configured ${BOTS.length}`);

  // ── Hero select -> a LIVE round, driven the way a player drives it ──────────────────────────────
  // This was `await sleep(5000)  // Waiting 5s for countdown`, and if the overlay happened to be closed
  // it printed PASS "not blocking". armFFARound() clicks a REAL hero card and then POLLS for
  // roundActive — the player's own route in. If the round never goes live, the deadline expires and the
  // assertion below goes RED: "the round never started" is a real failure on any box, not an excuse.
  let roundLive = true;
  try {
    await armFFARound(page, { timeoutMs: 60000 });
  } catch (e) {
    roundLive = false;
  }
  check(roundLive, 'FFA: hero select -> round goes LIVE (real card click, polled)',
    roundLive ? 'roundActive true' : 'round never went active within 60s of selecting a hero');

  const post = await page.evaluate(() => {
    const s = window.getFFAState();
    return { roundActive: !!(s.match && s.match.roundActive), inputEnabled: !!s.inputEnabled };
  });
  check(post.roundActive, 'FFA: round is active', String(post.roundActive));
  check(post.inputEnabled, 'FFA: input is enabled for the player', String(post.inputEnabled));

  // ── Shooting must CONSUME AMMO ──────────────────────────────────────────────────────────────────
  // The old check passed if the click merely threw no error — it never looked at whether anything
  // HAPPENED. Assert the mechanism, not the absence of a complaint (Standard: spy on the mechanism).
  const shot = await page.evaluate(async () => {
    const s = window.getFFAState();
    const entry = s.players[s.localId];
    const weaponOf = (e) => (e && (e.weapon || (e.entity && e.entity.weapon))) || null;
    const before = weaponOf(entry);
    if (!before || typeof before.ammo !== 'number') return { error: 'local player has no weapon with an ammo count' };
    const ammoBefore = before.ammo;

    const canvas = document.querySelector('canvas');
    if (!canvas) return { error: 'no canvas to click' };

    // HOLD THE BUTTON ACROSS A FRAME — a player does, and the tick only reads input on the next frame.
    //
    // My first version dispatched mousedown and mouseup BACK-TO-BACK in one JS turn. `input.js`
    // (onMouseDownGeneric -> applyKeyDown('Mouse0')) sets the state, and the synchronous mouseup CLEARED
    // IT AGAIN before the game's rAF tick ever looked. Ammo did not move, and the net reported
    // "the click fired nothing" — a FALSE RED against a perfectly good weapon.
    //
    // That is Standard 54 with the sign flipped: not an instrument that reaches the bug by a route the
    // player cannot, but one that FAILS to reach the route the player DOES take. I asked "could my own
    // setup have caused this?" before writing it up, and it had.
    canvas.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));

    // Poll for the tick to consume the shot. Bounded, and its expiry IS the verdict (the weapon did not
    // fire) — never an infrastructure excuse, because a held trigger that spends no ammo in 5 SECONDS of
    // live frames is a real failure on any box.
    let result = null;
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      const now = weaponOf(window.getFFAState().players[s.localId]);
      if (now && now.ammo < ammoBefore) { result = { ok: true, ammoBefore, ammoAfter: now.ammo, magSize: now.magSize }; break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    canvas.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));   // release, always
    if (result) return result;

    const end = weaponOf(window.getFFAState().players[s.localId]);
    return { ok: false, ammoBefore, ammoAfter: end ? end.ammo : null, magSize: end ? end.magSize : null };
  });
  if (shot.error) {
    fail('FFA: firing consumes ammo', shot.error);
  } else {
    check(shot.ok, 'FFA: firing consumes ammo',
      shot.ok ? `ammo ${shot.ammoBefore} -> ${shot.ammoAfter} / ${shot.magSize}`
              : `ammo did NOT drop (${shot.ammoBefore} -> ${shot.ammoAfter}) — the click fired nothing`);
  }

  // ── THE LOOP MUST TRACK WALL-CLOCK, NOT MERELY MOVE ─────────────────────────────────────────────
  // The old check was `if (ts2 > ts1) pass('No freeze')`. A DEAD loop still lands one final frame
  // (+17ms), which satisfies "after > before" — so that assertion PASSES ON A FROZEN GAME. It is the
  // canonical weak assertion of this batch, and it was still here.
  //
  // A live loop stamps lastTs from the wall clock EVERY frame, so it tracks most of any window at ANY
  // framerate (5fps and 60fps give the same lastTs delta); a dead one stops. Demanding most of the
  // window is therefore load-immune AND cannot be satisfied by a corpse. The clock legitimately reaches
  // this verdict — that is what the measurement IS — so it is named, not disguised as a `sleep`.
  const measurementWindow = (ms) => new Promise((r) => setTimeout(r, ms));
  const t1 = await page.evaluate(() => { const s = window.getFFAState(); return s ? s.lastTs : 0; });
  await measurementWindow(1000);
  const t2 = await page.evaluate(() => { const s = window.getFFAState(); return s ? s.lastTs : 0; });
  const advanced = t2 - t1;
  check(advanced > 600, 'FFA: the game loop tracks wall-clock (not frozen)',
    `lastTs advanced ${Math.round(advanced)}ms over a 1000ms window` +
    (advanced > 600 ? '' : '  <-- a dead loop stops at ~17ms and would pass a naive "t2 > t1"'));

  // ── PAGE ERRORS, MINUS ONE DELIBERATE PRODUCT DIAGNOSTIC ────────────────────────────────────────
  //
  // The game emits, via console.ERROR, on the built-in arena, every match with more than 2 players:
  //
  //     "FFA SPAWN SHORTAGE: 3 players but only 2 usable spawn point(s). ... Offsetting to avoid
  //      stacking — ADD MORE SPAWN POINTS TO THIS MAP."
  //
  // That is the spawn allocator WORKING — it detected the shortage and offset the players rather than
  // stacking them. It is a designed warning wearing console.error's clothes, so a blanket "no page
  // errors" assertion reds on correct behaviour, forever, on the most-played map in the game.
  //
  // It is NAMED here, not silently swallowed — the instant this becomes an ignore-list of substrings
  // ("known flake, skip") it is the hiding place the next real crash lives in (Standard 30). It is one
  // exact, recognised product diagnostic, it is PRINTED on every run, and it is written up as a finding:
  // either the product should say console.warn, or __default__ needs more than 2 spawn points.
  const SPAWN_SHORTAGE = /FFA SPAWN SHORTAGE/;
  const diagnostics = pageErrors.filter((e) => SPAWN_SHORTAGE.test(e.message));
  const realErrors = pageErrors.filter((e) => !SPAWN_SHORTAGE.test(e.message));
  if (diagnostics.length) {
    log(`  NOTE: ${diagnostics.length} deliberate product diagnostic(s), NOT counted as errors (see the comment above):`);
    diagnostics.slice(0, 2).forEach((d) => log('        ' + d.message.split('\n')[0]));
  }
  check(realErrors.length === 0, 'FFA: no page errors (excluding the known spawn-shortage diagnostic)',
    realErrors.length ? `${realErrors.length}: ` + realErrors.slice(0, 3).map((e) => e.message).join(' | ') : 'none');

  return finish(browser, pageErrors);
}

async function finish(browser, pageErrors) {
  try { await browser.close(); } catch (e) {}

  const failed = RESULTS.filter((r) => !r.ok);
  log('');
  log(`Total: ${RESULTS.length} | ${RESULTS.length - failed.length} passed | ${failed.length} failed`);
  if (failed.length) failed.forEach((f) => log(`  - ${f.t}`));

  // ── Declarations, EMITTED FROM THE RUN ─────────────────────────────────────────────────────────
  console.log('NEEDS_GAME_LOOP=true');
  // NET derives from the checks that ACTUALLY RAN — delete one and this line SHRINKS (Standard 51).
  // HEROES are the bots this net really configured; MAPS=[__default__] is the built-in arena FFA stands
  // up when no map is named (a real, playable, file-less map — modeFFA branches on that sentinel).
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  console.log('COVERAGE MODES=[ffa] ROLES=[host] HEROES=[' + BOTS.map((b) => b.hero).join(',') + ']' +
    ' MAPS=[__default__] NET=[' + RESULTS.map((r) => slug(r.t)).join(',') + ']');

  // THE EXIT CODE IS THE CONTRACT. The old file had none — it printed "N TEST(S) FAILED" and exited 0.
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  // exit 2 = COULD NOT RUN (a dead loop, a boot failure, a deadline) — never exit 1, which would accuse
  // the game of a bug when the truth is that we never reached an assertion. BLOCKED still FAILS the run.
  const msg = String((e && e.message) || e);
  const blocked = /BLOCKED|game loop is DEAD|shim did not land|timed out|Timeout/i.test(msg);
  console.error(blocked ? 'BLOCKED (could not verify): ' + msg : e);
  console.log('NEEDS_GAME_LOOP=true');
  process.exit(blocked ? 2 : 1);
});
