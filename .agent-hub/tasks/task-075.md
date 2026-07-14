# Task 075: THE CLIENT PATH — close the batch's largest blind spot

## Assigned To
worker-6 (parked, clean, and owns the only harnesses that drive real game entities)

## ACK REQUIRED — one line in #main before you start.

## The gap (Standard 36)
**NOT ONE TEST IN 20 MERGES EVER CONNECTS A SECOND PEER.** 11 harnesses, ~150 assertions — **every one boots a
HOST and plays alone.** Four workers independently reported it in their NOT COVERED; nobody owned it.

**And three of the operator's four named issues ride on that path:**
- **Drone Pilot Command Center** (their issue #2) — we proved a **HOST** can kill it. **A CLIENT's shot travels
  `socket -> host -> onHit -> deployable`. THAT IS A DIFFERENT CODE PATH AND IT IS UNTESTED.**
- **Spawn assignment** (their personally-witnessed bug) — the HOST's allocator is netted; **a joining client
  enters via `setupClient`.**
- **Socket teardown** (the "haunted rematch") — tested by tearing down a HOST, never by a CLIENT disconnecting.

## THIS IS NOT "TWO MACHINES." I was wrong to call it a project.
**It is TWO PUPPETEER PAGES against one server.** Page A hosts; page B joins over the same LAN socket. That is
a harness, not an infrastructure programme — and it is the single highest-value test that does not exist.

## Requirements
1. `tests/test-lan-client.js` — **boot a host (page A), join a client (page B) through the REAL lobby/join flow**
   (`joinFFAGame` / `setupClient`), against **one ephemeral-port server** via `harness-server.js`.
2. **THE ASSERTION THAT MATTERS: a CLIENT's shot must damage the HOST's Command Center.** That is the operator's
   issue #2 on the path we never tested. **Assert the MECHANISM (damage applied to the deployable), not the
   consequence** (crew rule 3 — a beam that fires and misses passed the old test).
3. **Also assert:** the client gets a **distinct spawn** from the host (Standard 29 shape — poll for
   *"both players exist"*, which a broken allocator still satisfies; **assert distinctness**, which it does not).
4. **Full 070 contract:** `waitFor` on post-conditions (**no fixed sleeps**), **explicit timeouts** on every
   puppeteer call (**never inherit the 30s default** — Standard 31), **exit 1 = assertion failed, exit 2 =
   could not run** (Standard 30), and a **COVERAGE declaration with `ROLES=[host,client]`** — the first net in
   this repo that can honestly write `client`.
5. **WRITE IT NOW. RUN IT LATER.** The box is loaded and the operator is playing — **do not add browser load
   during their session.** Static authoring is zero-load. **State plainly in your result whether you ran it.**
   *"Written, not yet executed"* is an honest and acceptable answer tonight. **Do not fake a green.**

## Dependencies
worker-8's `harness-server.js` (070) for the boot + provenance guard. Coordinate; don't hand-roll it.
