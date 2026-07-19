// teamColors.js — THE single source of truth for team → color. (Task 110)
//
// Before this module, FOUR separate tables each mapped team number → color:
//   modeFFA.js       TEAM_COLORS_HEX     (players + 099 team outlines)
//   mapFormat.js     spawnTeamColors     (in-game spawn rings)
//   mapEditor.js     SPAWN_COLORS        (editor spawn markers)
//   menuNavigation.js TEAM_COLORS_CSS    (lobby team dots)
// …plus a hand-copied mirror in tools/verify-tdm-team-outline.js. Two families
// DISAGREED: the spawn family made team 1 RED, the player family made team 1 BLUE —
// so a player's team outline did not match the spawn ring they stood on. This module
// is the ONE owner; every consumer reads window.getTeamColor / window.getTeamColorCSS,
// exactly as physics.js owns window.PLAYER_RADIUS / GROUND_Y.
//
// DIRECTION: team 1 = RED, aligned to the SPAWN family. The spawn rings are what is
// authored into maps and what a player physically sees on the ground; the 099 outlines
// were added *because* the spawns are colored, so the outlines conform to the spawns —
// not the reverse. These hex values ARE the spawn family's, so spawn rings render
// unchanged; player outlines + lobby dots adopt them. (One-line flip if we ever want
// team 1 = BLUE: swap the first two entries below.)
//
// Loads early (before mapFormat.js / menuNavigation.js / mapEditor.js / modeFFA.js) so
// every consumer can read window.getTeamColor at call time. validate.js enforces that
// load order (a window.X call must be exported by a prior script).
(function () {
  // team 1..N, index (team - 1). Teamless (0/falsy) is NOT a team color: each consumer
  // owns its own teamless fallback (random player color / gold spawn ring / gray lobby
  // dot), so getTeamColor returns null for it rather than inventing a shared default.
  var TEAM_COLORS_HEX = [0xff4444, 0x4488ff, 0x44ff44, 0xff8844];
  // Team 1: Red, Team 2: Blue, Team 3: Green, Team 4: Orange

  // Hex int for a real team (1..N); null for teamless — the caller supplies the fallback.
  function getTeamColor(team) {
    if (!team) return null;
    return TEAM_COLORS_HEX[(team - 1) % TEAM_COLORS_HEX.length];
  }

  // '#rrggbb' string derived from the same hex, for CSS consumers (lobby dots).
  // null for teamless — the caller supplies the fallback.
  function getTeamColorCSS(team) {
    var hex = getTeamColor(team);
    if (hex == null) return null;
    return '#' + ('000000' + hex.toString(16)).slice(-6);
  }

  // Display NAME for a real team (1..N); null for teamless — the caller supplies its own
  // fallback (e.g. '' on the scoreboard), matching getTeamColor's teamless contract. Names
  // were never centralized: consumers hand-typed 2-entry `['Team 1','Team 2']` tables that
  // folded team 3 -> "Team 1" and team 4 -> "Team 2" (ffaScoreboard did exactly that). This
  // is the one owner for the name, as the hex tables above are for the color. (Task 128)
  function getTeamName(team) {
    if (!team) return null;
    return 'Team ' + team;
  }

  window.TEAM_COLORS_HEX = TEAM_COLORS_HEX;
  window.getTeamColor = getTeamColor;
  window.getTeamColorCSS = getTeamColorCSS;
  window.getTeamName = getTeamName;
})();
