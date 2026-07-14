#!/bin/bash
# verify-citations-resolve.sh — does every SHA quoted in the committed record still RESOLVE?
#
# THE SIXTH VERB. Today, in order:
#     writing    != committing     (probes/baton were never `git add`ed)
#     committing != merging        (a commit on a DETACHED HEAD is reachable from nothing)
#     merging    != surviving      (Standard 94 — ancestry cannot see a revert)
#     surviving  != CURRENT        (pinned.md sat tracked and 1,417 lines stale)
#     current    != CITABLE        <- THIS FILE
#
# We spent a morning anchoring the record. The record is FULL OF QUOTED SHAs. And a SHA is only a
# name: `git cat-file -e` says the object EXISTS, but an object no ref points at is a loose object
# on death row, collected at the next `git gc`. worker-4 deleted a branch after proving the CONTENT
# was safe -- and orphaned 003a7a5, which the committed record cites six times.
#
#   CONTENT-LOSSLESS IS NOT SHA-LOSSLESS. `git cherry` blesses the deletion, honestly and
#   correctly, while answering a question nobody asked. The question a DELETE asks is
#   "IS ANYONE POINTING AT THIS SHA?" -- and for us the answer is in the record we just committed.
#
# When it finds orphans, protect them with refs (NOT branches -- refs/cited/ keeps `git branch`
# clean so a name-keyed scan does not chase them, while gc cannot touch them):
#     git update-ref refs/cited/<full-sha> <full-sha>
# A ref on a tip protects its whole ancestry, so N refs usually cover far more than N citations.
#
# EXIT: 0 = every cited commit resolves · 1 = orphaned citations, named · 2 = BLOCKED / control failed

set -u
REPO="${REPO:-/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena}"
BRANCH="${1:-integration/fix-batch-1}"
cd "$REPO" 2>/dev/null || { echo "BLOCKED: no repo at $REPO"; exit 2; }
git rev-parse --verify -q "$BRANCH" >/dev/null || { echo "BLOCKED: no branch $BRANCH"; exit 2; }

reachable() { [ -n "$(git for-each-ref --contains "$1" --count=1 --format='x' 2>/dev/null)" ]; }

# ---- POSITIVE CONTROL -------------------------------------------------------------------------
# The scan must be ABLE to say "orphaned". Forge a real unreachable commit, demand reachable()
# says no, and demand it says YES for the branch tip. Both directions, or the result means nothing.
# (A commit-tree with no ref pointing at it is exactly the state we are hunting.)
EMPTY=$(git hash-object -t tree /dev/null)
ORPHAN=$(git commit-tree "$EMPTY" -m "control: an unreachable commit" 2>/dev/null) \
  || { echo "BLOCKED: could not forge a control commit"; exit 2; }
reachable "$ORPHAN"                 && { echo "BLOCKED: ☠️ control commit reported REACHABLE — scan is blind."; exit 2; }
reachable "$(git rev-parse "$BRANCH")" || { echo "BLOCKED: ☠️ the branch tip reported UNREACHABLE — scan is broken."; exit 2; }
echo "positive control: 🔴 a forged unreachable commit IS reported orphaned, and the tip IS reported reachable."
echo

# ---- THE SCAN ---------------------------------------------------------------------------------
# Read the record OFF THE BRANCH, never off disk -- disk is not what anyone will be reading later.
REC=$(mktemp); trap 'rm -f "$REC"' EXIT
for f in $(git ls-tree -r --name-only "$BRANCH" -- .agent-hub); do
  case "$f" in *.md|*.jsonl) git show "$BRANCH:$f" >> "$REC" 2>/dev/null ;; esac
done
[ -s "$REC" ] || { echo "BLOCKED: read no record off $BRANCH"; exit 2; }

CITED=0; DEAD=0
for s in $(grep -oE '\b[0-9a-f]{7,40}\b' "$REC" | sort -u); do
  git cat-file -e "${s}^{commit}" 2>/dev/null || continue   # hex that isn't a commit: not a citation
  CITED=$((CITED+1))
  if ! reachable "$s"; then
    DEAD=$((DEAD+1))
    echo "  🔴 ORPHANED: $s  $(git log -1 --format=%s "$s" 2>/dev/null | cut -c1-56)"
  fi
done

echo
echo "commits cited by the record: $CITED   orphaned: $DEAD"
if [ "$DEAD" -gt 0 ]; then
  echo 'ORPHANED CITATIONS: the record quotes commits that no ref points at. They are alive only as'
  echo 'loose objects and `git gc` will take them. Protect each with:'
  echo '    git update-ref refs/cited/<full-sha> <full-sha>'
  exit 1
fi
echo "PASS: every commit the record cites is reachable from a ref. The citations resolve."
exit 0
