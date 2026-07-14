#!/bin/bash
# verify-merge-integrity.sh — does ANCESTRY still mean SHIPPED?
#
# Standard 94: "a history is not a state. --is-ancestor proves a commit was MERGED,
# not that its change SURVIVED." A merge is the one place a human hand can silently
# drop a hunk while ancestry keeps reporting a cheerful green tick.
#
# This asks the only question that closes that hole MECHANICALLY, with no judgment call:
#
#     For every merge M with parents P1,P2 --
#     is M's committed tree EXACTLY the tree git's automatic merge produces from P1,P2?
#
#   tree == auto  ->  git chose. No hand touched it. Nothing could have been dropped.
#   tree != auto  ->  a HUMAN altered the merge result. THIS is where content dies.
#
# Why this beats the alternatives (all three were tried, all three failed):
#   ancestry (--is-ancestor)   says SHIPPED, cannot see a revert.            INSUFFICIENT
#   content  (did lines live?) FALSE-ALARMS on work a later commit improved. WORSE
#   provenance (git log -S)    correct, but needs a human to judge fix-vs-revert. DOESN'T AUTOMATE
# Merge-integrity needs no judgment: it does not tell you fix-vs-revert, it tells you the
# MERGES ARE INNOCENT -- so the only suspects left are authored commits, which have an author
# you can go and ask. It shrinks the adjudication set instead of guessing at it.
#
# EXIT CODES (crew contract):
#   0 = PASS    every merge tree == its automatic merge. No hand-altered merges.
#   1 = RED     >=1 merge was hand-altered. Named, with its ^2. Go read that diff.
#   2 = BLOCKED could not run, OR the built-in positive control failed to fire.
#               A green from an unprovoked detector is worth nothing; we refuse to print one.

set -u
REPO="${REPO:-/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena}"
BRANCH="${1:-integration/fix-batch-1}"
BASEREF="${2:-testing-new-ai-hub}"

cd "$REPO" 2>/dev/null || { echo "BLOCKED: no repo at $REPO"; exit 2; }
git merge-tree --write-tree HEAD HEAD >/dev/null 2>&1 \
  || { echo "BLOCKED: git too old — needs 'merge-tree --write-tree' (git >= 2.38)"; exit 2; }

# ---------------------------------------------------------------------------
# POSITIVE CONTROL. Build a merge that IS a silent revert -- ancestry says SHIPPED
# while the feature line is gone from the tip -- and demand the detector fires on it.
# If this does not fire, the detector is blind and every green below is vacuous.
# Runs in a throwaway repo. Touches nothing real. No stash, ever.
# ---------------------------------------------------------------------------
CTRL="$(mktemp -d)"; trap 'rm -rf "$CTRL"' EXIT
(
  cd "$CTRL" || exit 2
  git init -q . && git config user.email c@c && git config user.name c
  printf 'a\nb\n' > f; git add f; git commit -qm base
  git checkout -qb feat; printf 'a\nb\nFEATURE\n' > f; git commit -qam feat
  git checkout -q -; printf 'a\nb\nOTHER\n' > f; git commit -qam other
  git merge --no-commit feat >/dev/null 2>&1
  printf 'a\nb\nOTHER\n' > f            # <-- FEATURE silently dropped. The exact crime.
  git add f && git commit -qm "Merge feat"
) >/dev/null 2>&1

cd "$CTRL" || exit 2
CM=$(git rev-parse HEAD)
# ancestry is happy -- that is the lie this tool exists to catch
git merge-base --is-ancestor "$(git rev-parse feat)" "$CM" || { echo "BLOCKED: control rig wrong"; exit 2; }
[ "$(git show HEAD:f | grep -c FEATURE)" -eq 0 ] || { echo "BLOCKED: control did not drop the line"; exit 2; }
CAUTO=$(git merge-tree --write-tree "$CM^1" "$CM^2" 2>/dev/null | head -1)
CACT=$(git rev-parse "$CM^{tree}")
cd "$REPO" || exit 2
if [ "$CAUTO" = "$CACT" ]; then
  echo "BLOCKED: ☠️  POSITIVE CONTROL DID NOT FIRE."
  echo "         A merge that provably dropped a line was reported CLEAN."
  echo "         The detector is blind. Any 'all clean' it prints is a vacuous zero."
  exit 2
fi
echo "positive control: 🔴 fired on a known silent revert — detector can see the crime."
echo

# ---------------------------------------------------------------------------
# THE REAL SCAN
# ---------------------------------------------------------------------------
BASE=$(git merge-base "$BASEREF" "$BRANCH" 2>/dev/null) || { echo "BLOCKED: no merge-base $BASEREF..$BRANCH"; exit 2; }
echo "base $(git rev-parse --short "$BASE")  ..  tip $(git rev-parse --short "$BRANCH")"

TOTAL=0; BAD=0
for M in $(git rev-list --merges --reverse "$BASE".."$BRANCH"); do
  P2=$(git rev-parse -q --verify "$M^2" 2>/dev/null) || continue
  TOTAL=$((TOTAL+1))
  AUTO=$(git merge-tree --write-tree "$M^1" "$P2" 2>/dev/null | head -1)
  ACT=$(git rev-parse "$M^{tree}")
  if [ "$AUTO" != "$ACT" ]; then
    BAD=$((BAD+1))
    echo "🔴 HAND-ALTERED  merge $(git rev-parse --short "$M")  ^2 $(git rev-parse --short "$P2")"
    echo "                 $(git log -1 --format=%s "$M" | cut -c1-70)"
  fi
done

# Commits authored straight onto the integration line are the other place content can die.
echo
echo "commits authored directly on the line (not via a merge):"
git rev-list --no-merges --first-parent "$BASE".."$BRANCH" | while read -r c; do
  ST=$(git show --stat --format="" "$c" | tail -1)
  printf "  %s  %-52s %s\n" "$(git rev-parse --short "$c")" \
    "$(git log -1 --format=%s "$c" | cut -c1-52)" "${ST:-<EMPTY — no tree change>}"
done

echo
if [ "$TOTAL" -eq 0 ]; then echo "BLOCKED: zero merges scanned — wrong base?"; exit 2; fi
if [ "$BAD" -gt 0 ]; then
  echo "RED: $BAD of $TOTAL merges were hand-altered. Ancestry is LYING about those."
  exit 1
fi
echo "PASS: $TOTAL/$TOTAL merge trees == git's automatic merge. No hand touched any merge."
echo "      => no merge on this branch could have silently reverted another."
echo "      NOT a claim that the branches are correct — only that INTEGRATION added no lie."
exit 0
