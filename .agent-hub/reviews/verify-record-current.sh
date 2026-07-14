#!/bin/bash
# verify-record-current.sh — is the committed record still the SAME FILE as the live one?
#
# The fifth verb. Today we found, in order:
#     writing != committing        (probes/baton were never `git add`ed)
#     committing != merging        (a commit on a DETACHED HEAD is reachable from nothing)
#     merging != surviving         (Standard 94 — ancestry cannot see a revert)
#     surviving != CURRENT         <- THIS FILE
#
# pinned.md was never untracked. It was the ONE file the old allow-list protected. It sat on the
# branch, reachable, byte-perfect, for thirty-one hours -- 1,417 lines out of date, missing the
# forty-six standards written to stop exactly the mistakes we kept making. Every instrument said
# PRESENT. `git ls-tree` said PRESENT. Present is not current.
#
# The hub CLI only ever writes to the MAIN repo working tree. Every other worktree holds a COPY
# of the committed blob -- so `git status` in a worktree compares the committed copy to itself,
# is always clean, and can NEVER see this. That clean status is the whole trap.
#
# RUN THIS AT PARK TIME, AS THE LAST ACTION -- not continuously.
# pinned.md grows every time the leader pins a standard, so during a live session this gate is
# RED BY CONSTRUCTION: it went 2888 -> 2918 -> 2953 in the ten minutes I spent committing the fix
# for it being stale. Chasing that commit-by-commit is a tail-chase.
#
# The tempting "fix" is to reclassify pinned.md as append-only so the gate goes green. DON'T.
# That is fixing the instrument to make the number look right, and the red is TRUE -- the
# committed record really IS behind. What the red means is "re-anchor before you park", and the
# number that matters is the SIZE of the gap: 35 lines behind is a live session; 1,417 lines
# behind is thirty-one hours of standards that were never committed at all.
#
# EXIT CODES:
#   0 = PASS     every authored record on the branch matches the live file.
#   1 = STALE    an authored record has drifted. Named, with the gap. Re-anchor it.
#   2 = BLOCKED  could not run, or the positive control failed to fire.

set -u
LIVE="${LIVE:-/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena}"          # the hub's only write path
BRANCH="${1:-integration/fix-batch-1}"

[ -d "$LIVE/.agent-hub" ] || { echo "BLOCKED: no live .agent-hub at $LIVE"; exit 2; }
cd "$LIVE" || exit 2
git rev-parse --verify -q "$BRANCH" >/dev/null || { echo "BLOCKED: no branch $BRANCH"; exit 2; }

# APPEND-ONLY: these grow every time anyone posts, including the post announcing this run.
# Drift here is EXPECTED, not a bug -- but it still means the anchored copy is behind, so it is
# reported, just not fatal. Re-anchor them before parking.
is_append_only() {
  case "$1" in
    .agent-hub/channels/*.jsonl|.agent-hub/channels/message-counter|\
    .agent-hub/channels/channel-counter|.agent-hub/messages.jsonl|.agent-hub/task-counter) return 0 ;;
    *) return 1 ;;
  esac
}

# ---- POSITIVE CONTROL: a file we KNOW differs must be reported STALE. -------------------------
# Without this, "0 stale" is indistinguishable from "the comparison never ran".
CTRL=$(mktemp); trap 'rm -f "$CTRL"' EXIT
CTRL_HIT=0
probe() { # $1=path  -> echoes "STALE"/"OK"
  local blob live
  blob=$(git show "$BRANCH:$1" 2>/dev/null | shasum | cut -d' ' -f1) || return
  live=$(shasum "$1" 2>/dev/null | cut -d' ' -f1)
  [ -z "$live" ] && { echo "GONE"; return; }
  [ "$blob" = "$live" ] && echo "OK" || echo "STALE"
}
# A control that only proves `shasum` can tell two strings apart is VACUOUS -- it never exercises
# the scan. So: really perturb a really-tracked live file, demand probe() reports STALE, then
# restore it FROM THE BRANCH BLOB and ASSERT the restore landed. (Write-and-undo on a file whose
# exact bytes are in git. No `git stash`, ever -- refs/stash is one stack shared by 13 worktrees.)
# Pick the control DYNAMICALLY. A hardcoded control file (pinned.md) meant the gate went BLOCKED
# exactly when it had something to report -- the live pinned.md grows every time the leader pins a
# standard, so the one file guaranteed to be stale was the one I had chosen to prove I could see
# staleness. A control must be a file that currently MATCHES; any of the ~200 tracked ones will do.
CTRL_SRC=""
while read -r c; do
  [ -f "$c" ] || continue
  if [ "$(probe "$c")" = "OK" ]; then CTRL_SRC="$c"; break; fi
done < <(git ls-tree -r --name-only "$BRANCH" -- .agent-hub)
[ -n "$CTRL_SRC" ] || { echo "BLOCKED: not one tracked record matches its live file — no clean control exists."; exit 2; }
BEFORE=$(shasum "$CTRL_SRC" | cut -d' ' -f1)
printf '\nCANARY-LINE-NOT-IN-THE-BLOB\n' >> "$CTRL_SRC"          # <-- real drift, on the real file
[ "$(probe "$CTRL_SRC")" = "STALE" ] && CTRL_HIT=1
git show "$BRANCH:$CTRL_SRC" > "$CTRL_SRC"                        # restore from the blob
AFTER=$(shasum "$CTRL_SRC" | cut -d' ' -f1)
[ "$BEFORE" = "$AFTER" ] || { echo "BLOCKED: ☠️ RESTORE DID NOT LAND — $CTRL_SRC is modified. FIX IT BY HAND."; exit 2; }
[ "$CTRL_HIT" -eq 1 ] || { echo "BLOCKED: ☠️ positive control did not fire — the scan is BLIND to drift."; exit 2; }
echo "positive control: 🔴 fired on real drift in \"$CTRL_SRC\" — and the restore was asserted."
echo

# ---- THE SCAN -------------------------------------------------------------------------------
STALE=0; DRIFT=0; GONE=0
while read -r f; do
  R=$(probe "$f")
  case "$R" in
    STALE)
      if is_append_only "$f"; then
        echo "  ~ DRIFT (append-only, expected): $f"; DRIFT=$((DRIFT+1))
      else
        BL=$(git show "$BRANCH:$f" | wc -l | tr -d ' '); LL=$(wc -l < "$f" | tr -d ' ')
        echo "  🔴 STALE: $f    branch=${BL} lines · live=${LL} lines"; STALE=$((STALE+1))
      fi ;;
    GONE) echo "  ⚠️  on branch but MISSING from the live tree: $f"; GONE=$((GONE+1)) ;;
  esac
done < <(git ls-tree -r --name-only "$BRANCH" -- .agent-hub)

echo
echo "stale authored records: $STALE   append-only drift: $DRIFT   missing live: $GONE"
if [ "$STALE" -gt 0 ]; then
  # NOTE the single quotes. The first version of these three lines used a DOUBLE-quoted string
  # containing `git status` in backticks -- and the shell EXECUTED it, splicing a live status
  # dump into the middle of the sentence. In a gate whose whole subject is instruments that lie.
  # Prose never goes in double quotes. Ever.
  echo 'STALE: the committed record is NOT the record. Copy the live file into the integration'
  echo '       worktree and commit. `git status` in a worktree CANNOT see this — it compares'
  echo '       the committed copy to itself and reports clean.'
  exit 1
fi
echo "PASS: every authored record on $BRANCH matches the live file."
[ "$DRIFT" -gt 0 ] && echo "      ($DRIFT append-only file(s) have grown since the last anchor — re-anchor before parking.)"
exit 0
