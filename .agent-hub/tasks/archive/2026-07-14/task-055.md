# Task 055: Server hardening — one throw kills the LAN game for everyone

## Assigned To
worker-8 (after task 054)

## Standing rules (read .agent-hub/pinned.md)
- **Branch base: `wip/uncommitted-2026-07-13`** — NOT `testing-new-ai-hub`. FFA is broken at HEAD without it.
- **NO MERGES** to `testing-new-ai-hub` or `main`. The reviewer stages passing branches onto `integration/fix-batch-1`.
- Code organisation is YOUR call now (operator). Put code where it belongs; justify it in your writeup.
- Use `ce-work` to implement. Test what you change. Report `done` in `#main` naming your branch.

Branch: `worker-8/task-055`

## Context
Your own task-045 H1 + H7, and worker-5's task-042 H1.

## Requirements
1. **No crash guard anywhere.** No `process.on('uncaughtException')`, no
   `unhandledRejection`, no Express error middleware. And Socket.IO handlers — unlike Express
   routes — have NO error boundary: a single uncaught throw in one handler takes the whole LAN
   server down for **every player in the match**. Add the boundary; fail one socket, not the game.
2. **Stored XSS via `POST /api/menus`** (worker-5's find): unauthenticated, writes the request
   body verbatim to disk, and every client renders `cfg.text` via `innerHTML` at boot. LAN-only,
   so this is not an internet-facing hole — but anyone on the network can persist script into the
   menu data. Validate on write, escape on render.
3. **Input spoofing (server.js:673)** — the clientId spread lets a client claim another's id.
   Trust the socket's identity, not the payload's.
4. `server.js:111` writes any JSON body to `maps/` with no schema check — wire in worker-7's
   `mapSchema.js` (task 048) if it has landed; otherwise reject unvalidated writes.
