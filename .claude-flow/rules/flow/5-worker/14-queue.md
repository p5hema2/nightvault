---
kind: normative
purpose: merge-slot.mjs take joins QUEUE.json at the end; the plain order, and the orphaned lines the next take clears.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Queue for the merge slot

One merge at a time: a ticket reaches the base branch only through the merge slot, rebased and with a green gate. One
worker holds the slot from its rebase to its merge, so the gate tests what lands; a documents-only landing takes it
too. The slot is the first line of `QUEUE.json` on the [coordination branch](../setup/06-coordination.md).

```mermaid
flowchart TD
  READY["Checks green, at uat<br/>all committed"]
  TAKE["merge-slot.mjs take --park<br/>the line joins QUEUE.json at the end"]
  WAITING["A waiting line<br/>no instance, the down hook run"]
  PARK["Park<br/>in a lane"]
  WAIT["The plain take waits<br/>outside a lane"]
  FIRST["First in line:<br/>holds the slot"]
  LAND["Rebase, gate, push,<br/>pull request, merge"]
  GONE["Out of the queue"]

  READY --> TAKE
  TAKE -->|"no line before it"| FIRST
  TAKE -->|"behind another line"| WAITING
  WAITING -->|"in a lane"| PARK
  WAITING -->|"outside a lane"| WAIT
  PARK -->|"the lines ahead are gone"| FIRST
  WAIT -->|"the lines ahead are gone"| FIRST
  FIRST --> LAND
  LAND -->|"release"| GONE
  WAITING -.->|"orphaned: the next take clears it"| GONE
```

## Taking a place

When the [checks](11-review.md) are green and the ticket is [at `uat`](13-uat-written.md), all committed, the session
starts `node .claude-flow/scripts/lanes/merge-slot.mjs take --ticket <ID> --park` in the background from the starting
checkout. First in line it returns and the session lands; behind another line it prints the park steps and the ticket
[parks](15-park.md). Outside a lane `--park` waits as the plain `take` does, until the line is first.

**A waiting ticket has no instance**: `take` says when to run the `down` hook; it comes up again only in the slot.

## The order

A line joins at the end and leaves when its lane releases it, after its landing or when it gives up the slot. Nothing
overtakes, moves, steals or steps over a line.

## Orphaned lines

A line whose take, session and lane runner are all gone on its machine is **orphaned**; the board's line lives while
the board that took it lands. The next `take` behind it
removes it, in one coordination commit for every orphaned line ahead of it; `status` and the board name it until then.
A line of another machine, or one this machine has no record of, is never cleared from here.
