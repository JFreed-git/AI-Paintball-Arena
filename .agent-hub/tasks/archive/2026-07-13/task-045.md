# Task 045: Code Review — Server, Networking, Build, Validate & Audio

## Assigned To
worker-8

## Context
Operator has requested an extensive code review of the ENTIRE project. The codebase is
split into 8 review domains (tasks 038-045), one per worker. This is your domain.

This is a **review-only** batch: find and document problems. Do NOT fix them, do NOT
create a branch, do NOT commit. Fixes will be cut as a separate batch of tasks from
your findings. Read `CLAUDE.md` and `docs/networking-and-server.md` for architecture
context before you start.

## Description
Run a full code review of the server, the LAN networking layer, the production build,
the test/validation harness, and audio.

Note: LAN multiplayer + remote-player sync for the Drone Pilot hero landed very
recently (see recent commits) — the networking path is the newest, least-exercised code
in the project. Give the Socket.IO event contract a hard look.

**You MUST use the `ce-code-review` skill** (invoke it via the Skill tool:
`compound-engineering:ce-code-review`). The whole project is the subject, not just the
current diff — scope the review to the files below and review them as if they were
newly written code. If the skill's default scope is the working diff, direct it at
your assigned files explicitly.

## Relevant Files
- server.js — Express + Socket.IO, REST API, static/production serving
- config.js, environment.js
- build.js — concat + minify to bundle.min.js
- validate.js — static analysis + Puppeteer smoke tests (`npm test`)
- audio.js

## Review Focus
1. **Socket.IO contract**: every event the client emits has a server handler and vice
   versa; payloads validated; host-authority assumptions enforced server-side rather
   than trusted from the client; what happens on disconnect / reconnect / host leaving /
   two hosts / a message arriving after a round ends.
2. **Server robustness**: unhandled promise rejections, uncaught throws taking the
   process down, room/lobby state that is never cleaned up (leak per game), path
   traversal or unvalidated input on the REST/file endpoints (LAN-only, but still).
3. **Build**: does build.js's concatenation preserve the script order that index.html
   depends on? Is the file list hand-maintained (i.e. will a new module be silently
   dropped from the bundle)? Does the server's bundle auto-detection fall back safely?
4. **validate.js**: are its static checks and smoke tests actually asserting anything
   meaningful, or can they pass while the game is broken? Gaps worth closing.
5. **Audio**: listener/context leaks, sounds never released, autoplay-policy handling.
6. Unguarded null/undefined access.

## Output
Write findings to `.agent-hub/tasks/task-045-result.md`. For each finding give:
file, approximate line, **severity (CRITICAL / HIGH / MEDIUM / LOW)**, what is wrong,
why it is wrong, and a suggested fix. Note explicitly if a focus area is clean.
Then post a short summary (counts by severity + the top issues) to `#main` as a
`--type message` directed `--to leader`.

## Dependencies
None
