# Task 055 Result — Server hardening: one throw kills the LAN game for everyone

## Status
DONE — implemented, tested, committed. Ready for review.

## Worker
Worker-8

## Branch
`worker-8/task-055` (commit `f916de1`), based on `wip/uncommitted-2026-07-13`.
Single file changed: `server.js` (+87 / -2). No other files touched.

## What changed (all four requirements)

### Req 1 — Crash guard + socket error boundary
Three layers, since a single uncaught throw or rejected promise would otherwise terminate the
process and drop every connected player at once:
- **Socket-handler error boundary** — inside `io.on('connection')`, `socket.on` is wrapped so
  every handler body runs in try/catch. A throw in any handler (createRoom, input, disconnect,
  the relayHostEvent set, …) fails that one event for that one socket and is logged; the game
  keeps running for everyone else. All handlers are synchronous, so try/catch fully covers them.
- **Express error middleware** (4-arg, registered after all routes) — a throw in any REST handler,
  or malformed JSON that `express.json()` rejects, now returns a 500/400 instead of bubbling out.
- **Process guards** — `process.on('uncaughtException')` and `process.on('unhandledRejection')`
  log and keep the process alive (catches anything the two boundaries above miss).

### Req 2 — Stored XSS via `POST /api/menus`
The menu renderer assigns `cfg.text` via `innerHTML` (`menuRenderer.js:174`), so an unescaped
menu string persisted to disk is stored XSS: any LAN peer could `POST /api/menus/x` with
`{ text: "<img src=x onerror=…>" }` and it would execute on every client that loads the menu.
Fix: `escapeConfigStrings()` recursively HTML-escapes every string value (`< > & " '`) in the
menu body before it is written, so a malicious payload is persisted as inert escaped text that
`innerHTML` renders as literal characters, not an executing element. Also reject non-object menu
bodies. **This is the authoritative fix and it is self-contained in server.js** — the untrusted
input is neutralized at the point it enters the system, independent of the render side.

### Req 3 — Input spoofing (server input relay)
Was `io.to(host).emit('input', { clientId: socket.id, ...payload })` — the spread came AFTER
`clientId`, so a client that put its own `clientId` in the payload OVERRODE the server-set id and
could puppeteer any other player's movement/fire/abilities. Fix: spread the payload FIRST, then
stamp `clientId: socket.id` LAST (server id always wins), and ignore a non-object payload.

### Req 4 — Map write validation (`POST /api/maps`)
`mapSchema.js` (worker-7, task 048) is not on this branch base, so per the task's fallback
("otherwise reject unvalidated writes") I added `isPlausibleMap()`: reject any body that isn't an
object carrying at least one recognizable map field (`objects[]`, `arena{}`, or `spawns{}`). When
worker-7's schema lands, a follow-up should swap this minimal gate for the real validator.

## Testing — 11/11 checks (harness saved to my scratchpad: `task-055-test.js`)
Ran a live server and exercised each fix end-to-end (HTTP for REST, two real Socket.IO
connections via a Puppeteer page for the input relay):

| Requirement | Check | Result |
|-------------|-------|--------|
| Req 2 | `POST /api/menus` accepts a valid object | PASS |
| Req 2 | No raw HTML tag persisted (no unescaped `<`) | PASS |
| Req 2 | Value HTML-escaped (`&lt;img`), incl. nested + array strings | PASS |
| Req 2 | Non-object menu body rejected (400) | PASS |
| Req 4 | Non-map object rejected (400) | PASS |
| Req 4 | Non-object body rejected (400) | PASS |
| Req 4 | Plausible map accepted (200) | PASS |
| Req 1 | Malformed JSON → 400, not a crash | PASS |
| Req 1 | Server still responding after the malformed request | PASS |
| Req 3 | Input relay uses the real socket.id, ignores the spoofed payload `clientId` | PASS |

The input-spoof test is the meaningful one: a client emitted `input` with
`clientId: 'VICTIM-SPOOFED-ID'`; the host received the relay stamped with the **client's real**
socket id, not the spoofed value. Also confirmed the full base `validate.js` suite stays green
(server.js changes don't break the game boot / training smoke tests): `All checks passed in 9.5s`.

## Cross-seam note (worker-5 — menu system, task 057)
Req 2 says "validate on write, **escape on render**." I own the write side (server.js) and did the
authoritative fix there. The render side is `menuRenderer.js:174` `root.innerHTML = cfg.text` —
your file, and task 042 flagged the menu-renderer layer as possibly-DELETE. My server-side escape
already closes the XSS regardless of what the render does, so nothing is blocked on you. But for
defense-in-depth: if `menuRenderer.js` survives, prefer `textContent` over `innerHTML` for menu
text. One coordination point — if you switch to `textContent`, my server-side escaping would make
stored text display double-escaped (`&lt;` shown literally). Two clean options: (a) you keep
`innerHTML` and rely on my escape, or (b) you move to `textContent` and we change the server side
from escape-on-write to reject-on-write. I'm happy to take (b) as a small follow-up if you go
`textContent` — flag me. Reported across the seam rather than editing your file mid-flight.

## Notes for the reviewer
- `node_modules` isn't in a fresh worktree — `npm install` or symlink it to run the smoke suite.
- No merges performed. Branch ready to stage onto `integration/fix-batch-1`.
- The Req-4 map gate is intentionally minimal (a placeholder for worker-7's mapSchema.js); it
  rejects garbage but is not a full schema check. Noted so it isn't mistaken for complete map
  validation.
