# Task 090: Map editor — bug hunt AND a design review

## Assigned To
worker-6

## The operator's words
> "Have someone go through the map editor specifically looking for bugs as well as things that
> may technically work but aren't good design."

**Two jobs, and the second one is the unusual half. Do not skip it for the first.**

## Job 1 — bugs
Drive `mapEditor.js` in the real dev workbench (`npm run dev`). Actually use it: place geometry,
place spawns, save, reload, re-open, delete things, undo, resize, switch maps. Break it.

## Job 2 — bad design that "works"
This is a judgement call and the operator asked for your judgement. Things that function but
that a person would resent:
- actions with no undo · destructive actions with no confirm · state that silently doesn't persist
- things you can only do by knowing a keystroke nobody told you about
- a workflow that takes 12 clicks because nobody sat and did it 20 times in a row
- anything that would make authoring **24 spawns across 5 maps** (which is about to happen in 087)
  miserable

**Task 089 is adding spawn-rotation to this editor right now, and 087 will then use it to author
~20 spawns. You are the person who finds out that flow is painful BEFORE they do it 20 times.**

## Requirements
- **File findings; do NOT fix them.** Separate BUGS from DESIGN clearly — they get triaged
  differently and the operator asked for both.
- Rank the design findings by how much they'd actually annoy someone. A ranked list of 6 real ones
  beats 30 nitpicks.
- State what you did NOT cover.

## Dependencies
None. Coordinate with worker-7 (089) if you both need the editor at once.
