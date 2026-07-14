/**
 * tools/require-puppeteer.js — resolve puppeteer from the REPO, never from a worktree.
 *
 * WHY THIS EXISTS:
 * The three verify-*.js harnesses used to do this:
 *
 *     require('/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena-worker-2/node_modules/puppeteer')
 *
 * An absolute path into ONE agent's git worktree. It worked, every time, for as long as that
 * directory existed — and `hub end-session` PRUNES worktrees. The moment the crew signs off,
 * that directory is deleted and all three harnesses die on `require`, before a single assertion
 * runs. Not red. Crashed. The fixes stay fixed and nothing ever re-checks them again: an inert
 * guard, arriving by demolition rather than by omission.
 *
 * The nets in question guard the unkillable Command Center, the corpse that kept firing, and the
 * mover seam — i.e. the three things most worth never regressing.
 *
 * They passed because of WHERE THEY HAPPENED TO BE RUN. That is the exact property this batch
 * spent a day deleting from the game, sitting in the tools built to delete it.
 *
 * WHY NOT JUST require('puppeteer'):
 * A git worktree has no node_modules of its own, so Node's upward search from
 * <worktree>/tools/ finds nothing and throws. That is precisely why the absolute path was
 * written in the first place. So: try the normal resolution first (correct when run from the
 * repo, or from a worktree that has its own install), and otherwise ask GIT where the real
 * repo is — `--git-common-dir` points at the MAIN repository's .git from inside any worktree.
 *
 * NO SILENT FALLBACK: if neither path resolves, this THROWS with both attempts named. A harness
 * that cannot find its browser must say so, not skip.
 */

var path = require('path');

function loadPuppeteer() {
  var attempts = [];

  // 1. Normal resolution — correct from the repo, and from any worktree with its own install.
  try {
    return require('puppeteer');
  } catch (e) {
    attempts.push("require('puppeteer') from " + __dirname + ' -> ' + e.code);
  }

  // 2. Ask git where the REAL repo lives. --git-common-dir resolves to the main repository's
  //    .git even when we are inside a linked worktree, so this survives worktree pruning.
  try {
    var execSync = require('child_process').execSync;
    var commonDir = execSync('git rev-parse --path-format=absolute --git-common-dir', {
      cwd: __dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    var repoRoot = path.dirname(commonDir);
    var resolved = path.join(repoRoot, 'node_modules', 'puppeteer');
    return require(resolved);
  } catch (e2) {
    attempts.push('git-common-dir resolution -> ' + e2.message);
  }

  throw new Error(
    'INFRASTRUCTURE (not an assertion): cannot resolve puppeteer.\n  ' +
    attempts.join('\n  ') +
    '\nRun `npm install` in the repository root.'
  );
}

module.exports = loadPuppeteer();
