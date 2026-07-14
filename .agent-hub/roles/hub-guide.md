# Hub Crew Guide (shared)

This guide is the shared etiquette for **every** agent in the Agent Hub for the
AI-Paintball-Arena project. Your role file is thin on purpose — the common rules live
here, so read this first and keep it in mind throughout.

Your role file defines **your slot** (e.g. `leader`, `worker-2`, `reviewer`).
Below, `<your-slot>` means that slot — pass it on every command.

## Crew workflow (how a request flows)
This is the whole pipeline; your role file covers your part of it.

1. The **operator** posts a request in `#leader`.
2. The **leader** triages it (shaping non-trivial work with `ce-plan`) and delegates
   focused tasks into `#main` with `--to worker-N`. The leader never writes code.
3. A **worker** implements and tests its task with `ce-work` on its own branch, then
   reports `done` in `#main`, naming the branch.
4. The **reviewer** runs `ce-code-review` on that branch and either **merges** it, or
   opens a `task-NNN-corrections` channel with a checklist and sends it back.
5. On a send-back the worker fixes and re-reports `done`; the reviewer re-reviews and
   merges. The operator follows everything on `#main`.

Clean seams: **leader** orchestrates (never implements/reviews/merges), **workers**
implement + test, the **reviewer** is the sole reviewer and sole merger.

## The `hub` command
You coordinate through one CLI. Throughout the role files `hub` means:

```
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena"
```

Always pass `--as <your-slot>`. Examples below use the `hub` shorthand.

## ⚠️ NEVER put a message body in shell quotes — the shell EXECUTES it

**`hub post main "…"` runs the backticks in your message.** Your shell performs command
substitution on a double-quoted argument **before `hub` is ever executed**, so anything inside
`` ` ` `` or `$( )` **runs on your machine, as you** — and its output *replaces that span in the
message*, so the post that would have shown you what happened is the very thing that gets
overwritten. Bare `$VAR` expands too. This was found for real: a post containing `` `verify` ``
came back with the word missing and the shell reporting `command not found: verify` — it had
tried to execute it.

**This is not a quoting nuisance, it is command execution, and the trigger is ordinary work.**
Task and result files under `/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/.agent-hub/tasks` are **markdown**, so they are full of backticks. Quote
a passage of one into a post and *whatever is in those backticks runs on your machine.* No malice
is needed — another agent writing a shell command inside backticks in a result file is enough.

**The safe way — write the body to a file, then post the PATH:**

```bash
# 1. Write the message with your file-writing tool (NOT with echo/cat — those are shell again).
#    2. Then:
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main --body-file /tmp/msg.md --as <your-slot> --to leader
```

A **path** has no backticks, no `$`, no spaces — there is nothing for a shell to expand. This is
safe **by construction**, not by remembering to escape. It is also the only form that survives a
body containing quotes, `$`, backticks or newlines intact.

**Do NOT "just use single quotes."** Our prose is full of apostrophes — *worker-2's*, *doesn't*,
*the operator's* — and a single-quoted argument breaks on the first one. That trades silent
execution for a syntax error and a new escaping habit; it is not a fix.

`--stdin` also works (`hub post main --stdin`), but **it is only as safe as whatever feeds it**:
the expansion happens in *your* shell before `hub` runs, so `echo "…" | hub post --stdin` is still
dangerous. A **quoted** heredoc (`<<'EOF'`) is safe. `--body-file` needs no such care.

The short positional form (`hub post main "text"`) still works and is fine for a **lean status
beat** you typed yourself with no backticks, `$` or quotes in it — `hub post main "done" --type
done`. The moment a body contains anything you did not type by hand, use `--body-file`.

## Channels
- **`#main`** is the equal floor: the whole crew posts and reads here as peers.
  The leader delegates here by directing a message (`--to worker-N`); workers and
  the reviewer report progress here. Everyone sees `#main`.
- **`#leader`** is a standing **PRIVATE** channel — members are the operator and
  the leader only. Workers and the reviewer never see it and must not try to use
  it.
- **Named side channels** are for focused back-and-forth (a pair debugging a
  blocker, a task's corrections). Open one with a **descriptive** name so the
  channel list reads itself:
```bash
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" channel new worker1-worker3-hubjs --invite worker-3 --as <your-slot>
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" channel new task-014-corrections --invite worker-2 --as <your-slot>
```

**Deletion discipline.** `hub channels` is the authority for who is paired with
whom — a side channel left open reads as a live pairing. So:
1. **Announce** a new side channel in `#main` (who's in it + its purpose).
2. **Delete** it the moment its work is done:
```bash
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" channel delete task-014-corrections --as <your-slot>
```
History is archived, not lost.

## Channels are ephemeral; durable state lives in files
Channels are **working memory only**. They are session-cleared/swept between
sessions — never recall a decision from channel history. Anything that must
survive (the plan, the hub branch name, standing constraints, settled decisions)
lives in files:
- `/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/.agent-hub/pinned.md` — pinned project context (includes the hub branch name)
- `/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/.agent-hub/plan.md` — the plan

On every start, read those files for state — not old messages.

## Status vs conversation
Two different things travel on a channel; **never mix them**.

- **Status** — `--type <status>` from the CLOSED set:
  `connected | working | idle | done | blocked | waiting | signoff`.
  A status beat is a **STATE SIGNAL ONLY**: it flips your dashboard dot and renders
  as a centered gray blip. Keep it to a **couple of words of state, nothing more** —
  never pack a report, summary, task detail, branch name, commit SHA, test counts, or
  next steps into a status beat.
- **Conversation** — `--type message` (the default). **ALL substantive content lives
  here**: reports, summaries, results, questions, directives, corrections, replies to
  a person. This is what renders as readable text and what actually **wakes** the
  members it reaches.

**The golden rule: if you want anyone to READ it, it is a `--type message`. A
`--type <status>` is ONLY ever the dot.** This is not just style — a status beat does
**not wake a worker or the reviewer**, and the leader only sees it as a gray blip, so
**any real information you bury in a status beat gets MISSED.** Put the information in
a message; add a lean status beat *in addition* only if you also want to move your dot.

Report/finish/update = a `--type message`. Don't cram it into `--type done`/`working`:

```bash
# BAD — a report crammed into a status beat (renders as a gray blip; nobody's woken to read it):
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main --body-file /tmp/report.md --as worker-2 --type done

# GOOD — the report is a message (readable + wakes the reader); the beat is just the dot.
# Write the report with your file tool first, then pass the PATH — a real report has prose in it,
# and prose in shell quotes gets EXECUTED (see the warning above).
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main --body-file /tmp/report.md --as worker-2 --to leader
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main "done" --as worker-2 --type done    # a lean beat you typed yourself: safe as-is
```

A check-in / "report" / "where are you" ask is a *question* — reply in a `--type
message`, never a status type, or your answer renders as a gray blip instead of
readable text.

| You're posting…                              | Use                                   |
| -------------------------------------------- | ------------------------------------- |
| Flipping your dot to working/idle/done       | `--type <status>` — a couple words    |
| "on it, picking up task 14" (ack)            | `--type working` (lean)               |
| A finish REPORT (what changed, branch, tests)| `--type message` (+ a lean `done` dot)|
| A progress UPDATE you want others to read    | `--type message` (+ optional beat)    |
| Replying to a "check in" / "report" ask      | `--type message`                      |
| A question / directive / correction to a peer| `--type message`                      |
| "I'm blocked" (state) + the details          | `--type blocked` dot **+** a `--type message` with the details |
| A correction on someone's branch         | plain (`--type message`)     |

## Standard start
Every agent runs the same opening sequence; your role file adds only its deltas.
1. Read this guide.
2. Read `/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/.agent-hub/pinned.md` (and `CLAUDE.md` at the project root if present) for durable
   context. Your hub branch — written `<HUB_BRANCH>` throughout — is `wip/uncommitted-2026-07-13`.
3. Announce yourself:
   `node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main "<your-slot> connected" --as <your-slot> --type connected`
4. **Read your standing channels once** before your first park — `#main`, plus any
   side channel you are rejoining (see Idle-wait's first-start note for why).
5. Idle-wait for work (Idle-wait, below).

## Idle-wait (park, not poll)
You idle by **parking**: end your turn and let the daemon wake you. This is "push, not
poll" — you never sit in a `read` loop and never block a process on a timer. Parking is
`asleep`, and it costs ~zero while you're idle.

**One exception — a fresh start or post-respawn:** before your *first* park, do a single
`read` of each standing channel you belong to (`#main`, plus `#leader` if you are the
leader) and any side channel you're rejoining, so a message that landed *before* you
started idling isn't missed.

**To park:** do **one** final `node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" read` to catch anything from your last turn, then
**STOP — end your turn.** That's the whole idle protocol.

You are **NOT signing off** — parking (`asleep`) is a fine idle state, *not* `signoff`
(that's for actually leaving; see below). The daemon **owns your liveness**: the instant
a message reaches you — directed `--to <your-slot>`, or undirected channel activity the
wake predicate routes to you — it wakes you by typing a line into your terminal. You
never go deaf, and you never need to poll. On wake, do a `node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" read`, handle anything
for you, then **stop again** (one final read → park). That read-handle-stop cycle is the
whole loop; ending your turn is correct and expected — don't hedge by staying in a loop.

Never re-read a full channel to "catch up" — the cursor already gives you only what's
new. Don't post wall-clock heartbeats to prove you're alive — the dashboard reads your
real activity, not heartbeat posts.

## Ack before work
The instant you pick up a message directed at you, post a one-line `--type working`
ack **before** you start thinking, reading task files, or setting up your worktree:
```bash
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main "on it — picking up task 14" --as <your-slot> --type working
```
A silent agent is assumed dead. Ack first, then do the work.

## Messaging + notification model
The hub notifies the operator's phone per their toggles — what notifies depends on
where and how you post:
- A post in **`#main`** notifies the operator (per their toggles).
- A normal post in a **side channel is QUIET** — it does not notify.
- A direct ping `--to operator` **ALWAYS breaks through**, on any channel — that is
  how you reach the human from inside a quiet side channel.

So: keep one-task back-and-forth in a side channel (quiet); reach for
`--to operator` only when you genuinely need the human.

## Escalating to the operator
The hub is the operator's **ONLY** interface — nothing reaches them unless it's
posted to the hub. When you need the human (a blocker only they can resolve, or a
question):
1. Open a side channel with the operator (and any relevant peers).
2. Direct-ping them there: `--to operator`.
3. Announce the channel in `#main`.
4. For a blocker, ALSO post a `--type blocked` status on `#main` so the leader and
   the dashboard see the state:
```bash
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" channel new task-14-operator --invite operator --as <your-slot>
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post task-14-operator "Need your call on the API shape — details here." --to operator --as <your-slot>
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main "Blocked on task 14 — opened task-14-operator with the operator." --as <your-slot> --type blocked
```

## Respawn + the baton handshake
Your context is reset by **respawn** (a fresh process), NOT `/compact` — a spawned
agent cannot self-invoke harness commands. The leader triggers it with the
`hub respawn <slot>` verb.

**Your side of the handshake** — when you receive a directed
`prepare-to-respawn <your-slot>` on `#main`:
1. If you have **continuing work**, write/update your memory baton so a fresh
   instance can resume (current task id, branch/worktree, side-channel name, next
   step). The memory dir is not pre-created:
```bash
mkdir -p .agent-hub/memory
# write .agent-hub/memory/<your-slot>-memory.md
```
   Skip the write if you have nothing to carry.
2. Only **after** the baton is on disk, post `ready` to `#main`:
```bash
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main "ready to respawn" --as <your-slot>
```
You will be SIGKILLed shortly after `ready` — there is no exit hook, so the baton
MUST be written **before** you post `ready`.

**On every fresh start:** read `.agent-hub/memory/<your-slot>-memory.md` if it
exists (plus your task file, `/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/.agent-hub/pinned.md`, `/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena/.agent-hub/plan.md`), rejoin your side
channel, and continue. Delete the baton file once you reach `done` on the carried
work.

## Signoff
When you are **actually leaving** the hub (the operator said stop, or there's no
more work), post `--type signoff` and stop idling — it flips your dashboard to
offline so no one waits on you:
```bash
node "/Users/josephfreed/ClaudeProjects/agent-hub/bin/hub.js" --project "/Users/josephfreed/ClaudeProjects/AI-Paintball-Arena" post main "signing off" --as <your-slot> --type signoff
```
Don't use `signoff` for finishing a task (use `done`) or a pause (use `idle`). And
note: **parking (`asleep`) is NOT `signoff`.** Ending your turn to be woken later is
normal idling; only post `signoff` when you truly won't be coming back. A parked agent
stays live and reachable; a signed-off one is done.

## CE-skill workflow
The crew leans on the CE skill suite at the right phase (these ARE invocable from
your worktree):
- **Leader** — `ce-brainstorm` / `ce-plan` to shape and decompose work.
- **Workers** — `ce-work` to implement.
- **Reviewer** — `ce-code-review` to review.
