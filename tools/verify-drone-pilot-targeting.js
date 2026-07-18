// Task 100 — bots target the Drone Pilot's body (teammates AND enemies) while they pilot the drone.
//
// Drives the REAL game headless: a TDM session with a Drone Pilot who has built a Command Center
// and is piloting the drone (_dpMode='drone'), plus a teammate bot and an enemy bot. It then asks,
// for each bot, WHAT THE BOT WOULD TARGET — the exact list-building mechanism the AI tick uses.
//
// Two properties under test (the operator's two wrongs in one sentence):
//   (a) TEAMMATE bots must not target the pilot at all — not the body, not the ally's CC/drone.
//   (b) While the pilot is IN THE DRONE, no bot should lock onto the pilot's abandoned, stationary
//       body — the drone/CC are the engageable things.
//
// It asserts on the MECHANISM (the candidate/target list), never on a downstream consequence like
// "did the bot's shot connect" (Std: spy on the mechanism, not the consequence).
//
// SURFACES:
//   - window.getAllHitCandidates(botEntity, botTeam)  — the raw provider output (shared with human
//     weapon fire). Present on every tree; used to CHARACTERIZE the bug on the base.
//   - window._ffaBuildAITargetList(botId)             — the AI-only list builder (my fix lives here).
//     Present only once task 100's fix is in the tree.
//
// Exit 0 = the properties hold | exit 1 = a real RED (bug present) | exit 2 = could-not-finish.

const puppeteer = require('./require-puppeteer');   // resolves from the REPO, not a pruned worktree
const { waitInPage } = require('../tests/harness-server');

const PORT = process.env.PORT || 3000;

function pass(m) { console.log('  \x1b[32mPASS\x1b[0m ' + m); }
function fail(m) { console.log('  \x1b[31mFAIL\x1b[0m ' + m); failures++; }
let failures = 0;

(async () => {
  const T = Number(process.env.HARNESS_TIMEOUT_MS || 180000);
  const browser = await puppeteer.launch({
    headless: 'new',
    timeout: T,
    protocolTimeout: T,
    args: [
      '--no-sandbox', '--disable-setuid-sandbox',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'
    ]
  });
  const page = await browser.newPage();
  const pageErrors = [];
  const IGNORE = [/pointer lock/i, /Failed to load resource/i, /WebGL/i];
  const noise = t => IGNORE.some(r => r.test(t));
  page.on('pageerror', e => { const t = e.message || String(e); if (!noise(t)) pageErrors.push(t); });
  page.on('console', m => { if (m.type() === 'error' && !noise(m.text())) pageErrors.push('console.error: ' + m.text()); });

  await page.goto('http://localhost:' + PORT, { waitUntil: 'networkidle2', timeout: T });
  await waitInPage(page,
    'typeof window.startTrainingRange === "function" && typeof window.getFFAState === "function" && typeof window.AIOpponent === "function"',
    { timeoutMs: T, label: 'FFA + AIOpponent globals to be exposed' });
  // dronePilot abilities only exist once the real hero JSON has loaded (the built-in fallback omits it).
  await waitInPage(page,
    "!!(window.HEROES || []).find(h => h.id === 'dronePilot' && h.abilities && h.abilities.length)",
    { timeoutMs: T, label: 'the dronePilot hero JSON to load with its abilities' });

  // ── Build the world: TDM, a piloting Drone Pilot, a teammate bot, an enemy bot ──
  const setup = await page.evaluate(async () => {
    function sleepFrames(n) { return new Promise(r => { let i = 0; (function tick() { i++; i >= n ? r() : requestAnimationFrame(tick); })(); }); }

    // Start as the Drone Pilot. Training Range is a LOCAL FFA SESSION (state.mode resolves to 'ffa'),
    // which registers the real FFA hit provider and gives us a real dronePilot with abilities.
    window.startTrainingRange({ _heroId: 'dronePilot' });

    // Poll for the local player instead of a fixed sleep.
    let st = null, player = null;
    for (let i = 0; i < 600; i++) {
      st = window.getFFAState && window.getFFAState();
      player = st && st.players && st.players[st.localId] && st.players[st.localId].entity;
      if (player && player.abilityManager) break;
      await sleepFrames(1);
    }
    if (!player) return { error: 'no local player after start' };
    const am = player.abilityManager;
    if (!am) return { error: 'no abilityManager on the pilot' };

    // Build the Command Center: activate -> confirm placement with LMB -> let the build timer complete.
    am.activate('deployCommandCenter');
    am.update(16);
    player.input = player.input || {};
    player.input.fireDown = true;
    am.update(16);                 // confirm placement -> _dpBuilding
    player.input.fireDown = false;
    am.update(3500);               // build timer completes (buildTimeMs ~3000)
    am.update(16);
    if (!(player._dpCC && player._dpCC.entity)) return { error: 'CC was not built: ' + JSON.stringify({ building: !!player._dpBuilding }) };
    if (!(player._dpDrone && player._dpDrone.entity)) return { error: 'drone was not spawned' };

    // Enter the drone: this is what "when I'm in my drone" means. _dpMode is the existing piloting flag.
    player._dpMode = 'drone';

    // Make it a TEAM match and put the pilot on team 1. The pilot's body team lives on the modeFFA
    // entry; the deployables read the Player's own _team.
    st.mode = 'tdm';
    st.players[st.localId].team = 1;
    player._team = 1;

    // Insert two REAL bots (real AIOpponent -> real Player), a teammate (team 1) and an enemy (team 2).
    function addBot(id, team, x, z) {
      const ai = new window.AIOpponent({ difficulty: 'Easy', arena: st.arena, spawn: { x: x, z: z }, color: 0x4444ff });
      ai.player._team = team;
      st.players[id] = { entity: ai.player, heroId: 'marksman', alive: true, isAI: true, aiInstance: ai, name: id, respawnAt: 0, team: team };
      return ai;
    }
    const mate = addBot('ai-mate', 1, 3, 0);
    const foe = addBot('ai-foe', 2, -3, 0);

    // Identify the pilot's body/CC/drone entities so we can look for them in each bot's list.
    const bodyEntity = player;               // the pilot's Player instance (its stationary body)
    const ccEntity = player._dpCC.entity;
    const droneEntity = player._dpDrone.entity;

    // For a given bot, report which pilot-owned things appear in the two surfaces.
    function inspect(botId) {
      const entry = st.players[botId];
      const botEntity = entry.entity;
      const botTeam = entry.team;

      // Surface 1: raw provider output (shared with human weapon fire).
      const cands = window.getAllHitCandidates(botEntity, botTeam) || [];
      const candHas = (ent) => cands.some(c => c.entity === ent);

      // Surface 2: the AI-only list builder (present only once the fix exposes it).
      let aiList = null, builderPresent = false;
      if (typeof window._ffaBuildAITargetList === 'function') {
        builderPresent = true;
        aiList = window._ffaBuildAITargetList(botId) || [];
      }
      const aiHas = (ent) => builderPresent && aiList.some(t => t.entity === ent);

      return {
        botTeam: botTeam,
        provider: { body: candHas(bodyEntity), cc: candHas(ccEntity), drone: candHas(droneEntity), total: cands.length },
        builderPresent: builderPresent,
        ai: builderPresent ? { body: aiHas(bodyEntity), cc: aiHas(ccEntity), drone: aiHas(droneEntity), total: aiList.length } : null
      };
    }

    return {
      ok: true,
      mode: st.mode,
      pilotMode: player._dpMode,
      pilotTeam: st.players[st.localId].team,
      builderPresent: typeof window._ffaBuildAITargetList === 'function',
      mate: inspect('ai-mate'),
      foe: inspect('ai-foe')
    };
  });

  if (setup.error) { fail('setup: ' + setup.error); await browser.close(); process.exit(2); }

  console.log('\n── World ──');
  console.log('  mode=' + setup.mode + '  pilot _dpMode=' + setup.pilotMode + '  pilot team=' + setup.pilotTeam +
    '  AI-builder exposed=' + setup.builderPresent);
  console.log('  teammate bot sees: ' + JSON.stringify(setup.mate));
  console.log('  enemy bot sees:    ' + JSON.stringify(setup.foe));

  // Assert on the AI surface if the fix exposes it; otherwise characterize on the raw provider.
  const mate = setup.mate;
  const foe = setup.foe;
  const mView = mate.builderPresent ? mate.ai : mate.provider;
  const fView = foe.builderPresent ? foe.ai : foe.provider;
  const surface = setup.builderPresent ? 'AI target list' : 'raw provider (base characterization)';
  console.log('\n── Asserting on: ' + surface + ' ──');

  // (a) A teammate bot must not be handed the pilot's body OR the ally's deployables.
  !mView.body ? pass('(a) teammate bot is NOT handed the pilot body') : fail('(a) teammate bot IS handed the pilot body (friendly fire)');
  !mView.cc ? pass("(a) teammate bot is NOT handed the ally's Command Center") : fail("(a) teammate bot IS handed the ally's Command Center");
  !mView.drone ? pass("(a) teammate bot is NOT handed the ally's drone") : fail("(a) teammate bot IS handed the ally's drone");

  // (b) No bot should be handed the pilot's abandoned body while piloting. Enemy MAY have the drone/CC.
  !fView.body ? pass('(b) enemy bot is NOT handed the piloting pilot body') : fail('(b) enemy bot IS handed the piloting pilot body (should engage the drone/CC)');

  console.log('\n── Page errors ──');
  pageErrors.length === 0 ? pass('no page errors') : fail('page errors: ' + JSON.stringify(pageErrors.slice(0, 5), null, 2));

  await browser.close();
  console.log('\n' + (failures === 0 ? '\x1b[32mALL CHECKS PASSED\x1b[0m' : '\x1b[31m' + failures + ' CHECK(S) FAILED\x1b[0m'));
  process.exit(failures === 0 ? 0 : 1);
})().catch(function (err) {
  // exit 0 = passed | exit 1 = a real RED | exit 2 = COULD NOT FINISH (infrastructure, no verdict).
  console.error('\n\x1b[31mINFRASTRUCTURE (not an assertion)\x1b[0m: ' + (err && err.message ? err.message.split('\n')[0] : err));
  console.error('Exiting 2 (could-not-finish) — no verdict was reached. This is NOT a test failure.');
  process.exit(2);
});
