#!/bin/zsh
# Start a server from a SPECIFIC worktree on an EPHEMERAL port, and PROVE it is serving
# that worktree's code before anything is allowed to trust it.
#
# Why: every standalone verifier in this project hardcodes :3000, which is a single shared
# resource across 10 worktrees. If someone else's server holds it, your `node server.js`
# dies with EADDRINUSE and your verifier silently talks to THEIR code — reporting their
# result as yours. The reviewer nearly failed task 051 that way, against worker-2's own
# pre-fix baseline server. A verifier that can silently test the wrong codebase is worse
# than no verifier.
#
# Usage: serve-proven.sh <worktree-dir> <sentinel-file> <sentinel-string>
#   Prints the port on success. Exits non-zero, loudly, on ANY doubt.

set -e
DIR="$1"; SENTINEL_FILE="$2"; SENTINEL="$3"
NODE=/opt/homebrew/bin/node

[ -d "$DIR" ] || { echo "FATAL: no such worktree: $DIR" >&2; exit 1; }

# Ephemeral port: ask the OS for a free one rather than fighting over 3000.
# FORCE_PORT exists ONLY so the negative controls can aim this at a squatted port and prove
# the guards below actually fire. Never set it in normal use.
if [ -n "$FORCE_PORT" ]; then
  PORT="$FORCE_PORT"
else
  PORT=$($NODE -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close();});')
fi
[ -n "$PORT" ] || { echo "FATAL: could not obtain a free port" >&2; exit 1; }

cd "$DIR"
PORT=$PORT nohup $NODE server.js > "/tmp/serve-proven-$PORT.log" 2>&1 &
SRV_PID=$!
sleep 3

# 1. Did OUR process actually survive? (EADDRINUSE would have killed it.)
kill -0 "$SRV_PID" 2>/dev/null || { echo "FATAL: our server died (EADDRINUSE?). See /tmp/serve-proven-$PORT.log" >&2; exit 1; }

# 2. Is the listener on our port actually OUR pid, from OUR worktree?
HOLDER=$(lsof -ti TCP:$PORT -sTCP:LISTEN 2>/dev/null | head -1)
[ "$HOLDER" = "$SRV_PID" ] || { echo "FATAL: port $PORT held by pid $HOLDER, not our $SRV_PID" >&2; kill $SRV_PID 2>/dev/null; exit 1; }
HOLDER_CWD=$(lsof -p "$HOLDER" 2>/dev/null | awk '$4=="cwd" {print $NF}')
[ "$HOLDER_CWD" = "$DIR" ] || { echo "FATAL: server cwd is '$HOLDER_CWD', expected '$DIR'" >&2; kill $SRV_PID 2>/dev/null; exit 1; }

# 3. THE ONE THAT MATTERS: is the code coming over the wire the code under test?
BODY=$(curl -s --max-time 5 "http://localhost:$PORT/$SENTINEL_FILE" || true)
[ -n "$BODY" ] || { echo "FATAL: could not fetch $SENTINEL_FILE from our own server" >&2; kill $SRV_PID 2>/dev/null; exit 1; }
if ! print -r -- "$BODY" | grep -q -- "$SENTINEL"; then
  echo "FATAL: served $SENTINEL_FILE does NOT contain the sentinel '$SENTINEL' — WRONG CODE ON THE WIRE." >&2
  kill $SRV_PID 2>/dev/null; exit 1
fi

echo "$PORT $SRV_PID"
