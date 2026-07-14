# Task 055 Result — Server hardening (corrected per SEAM 1)

## Status
DONE — corrected after the leader's SEAM 1 ruling. Implemented, tested, committed. Ready for review.

## Worker
Worker-8

## Branch
`worker-8/task-055` (commit `1de13ef`, amended), based on `wip/uncommitted-2026-07-13` @ 763a42d.
Files changed vs base: `server.js` (+63/-68), `docs/networking-and-server.md` (-11). Nothing else.

## Correction summary
My first pass HARDENED the `/api/menus` stored-XSS (escape-on-write). That was wrong: the leader's
SEAM 1 ruling (which I'd missed) assigns the whole JSON menu layer for DELETION — worker-5's task
057 removes the client half (`menuBuilder.js`, `menuRenderer.js`), and the server `/api/menus`
routes should go too. Hardening a route that's being deleted is throwaway work and guarantees a
collision on server.js. Per the leader's re-direction, I now **delete the endpoint** (eliminating
the vulnerability at the source) instead of escaping around it, and own the server-side deletion.

## What the branch does now

### Deleted (the XSS surface, at the source)
- All four `/api/menus` routes (GET list, GET/POST/DELETE `:name`), `MENUS_DIR`, `ensureMenusDir`.
- The `escapeConfigStrings` helper I'd added (dead once the route is gone).
- The `/menuBuilder.js` entry in `DEV_BLOCKED`.
- The `/api/menus` rows in `docs/networking-and-server.md`.
Replaced with a short comment explaining why the layer is gone. **Deletion proof:** base 763a42d
`server.js` has 4 `/api/menus` route definitions; HEAD has 0.

### Kept (the genuinely-good 055 work, untouched by the menu deletion)
- **Crash guard** — `process.on('uncaughtException'|'unhandledRejection')` + Express error
  middleware. One bad event no longer drops every player; malformed JSON returns 400.
- **Socket-handler error boundary** — `socket.on` wrapped inside `io.on('connection')`, so a throw
  in any handler fails that one event for that one socket, not the game.
- **Input-spoof fix** — the input relay spreads the payload FIRST then stamps `clientId: socket.id`
  LAST, so a client can't override its identity and puppeteer another player.
- **Maps write validation** — `POST /api/maps` rejects bodies that aren't a plausible map
  (`objects[]`/`arena{}`/`spawns{}`); minimal gate until worker-7's `mapSchema.js` lands.

## Proof no live consumer was orphaned
Grepped the whole tree for `/api/menus`. The only HTTP consumers are `menuBuilder.js`
(save/load/delete) and `menuRenderer.js` (`loadCustomMenus`) — **both in worker-5's 057 deletion
set**, and both already `.catch` a missing endpoint (menuRenderer falls back to default menus,
menuBuilder warns). No consumer outside those two, and none that breaks if the route 404s. One note
I raised to the leader: `menuRenderer.js` is a production file (`index.html:279`, `build.js:30`),
not dev-only — so 057 removing it also removes the "load custom menus from server" feature at boot,
which is 057's intended design.

## Testing
- **Deletion verified live** (fresh server): `GET /api/menus` → 404, `POST /api/menus/evil` with an
  `<img onerror>` payload → 404 (cannot persist a menu at all), `DELETE` → 404. XSS vector gone.
- **Kept fixes verified live**: maps validation rejects a non-map (400) / accepts a plausible map
  (200); malformed JSON → 400 with the server still responding; input-spoof relay stamps the real
  `socket.id` over a spoofed payload `clientId` (two real Socket.IO connections via Puppeteer).
- **Game still boots** with the routes gone: full `validate.js` suite green (10.3s) — `menuRenderer`'s
  boot fetch of `/api/menus` now 404s and falls back to defaults via its `.catch`, no breakage.

## Ordering note for the reviewer
Safe to stage in either order relative to 057: if 055 lands first, `menuRenderer.js` (still present
until 057) simply 404s on `/api/menus` and uses default menus — graceful, no crash. Once 057 lands,
the final job the leader assigned me is to VERIFY the XSS is fully gone end-to-end (no writer, no
`innerHTML` renderer) — I'll do that pass after 057 is staged.

## Notes for the reviewer
- `node_modules` isn't in a fresh worktree — `npm install` or symlink it to run the smoke suite.
- Full diff: `git show 1de13ef` (or `git diff 763a42d worker-8/task-055`). No merges performed.
