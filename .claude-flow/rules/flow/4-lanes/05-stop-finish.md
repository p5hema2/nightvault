---
kind: normative
purpose: Stop keeps the work in one commit and ends the lane; finish lands what the lane holds and claims nothing more.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Stop and finish

`worker.mjs stop` ends a lane now and keeps its work in one commit; `finish` lets it land what it holds, then ends it.
`ticket-stop` and `ticket-finish` act on one ticket's worker.

| | stop | finish |
| --- | --- | --- |
| when | at once, after one commit | after the last merge |
| session | ends; a resume reopens it | ends |
| instance | down | gone |
| worktree, branch | kept | gone |
| claim | kept | released |
| ticket | `wip` | `uat` |
| [end reason](02-start.md#how-a-lane-ends) | `stop` | `finish` |

## Stop

Stop leaves the merge slot's holder to finish its gate. Every session in work of the lane notes where it stands in its
work log, commits once and runs `worker.mjs stopped`; the lane closes the panes, takes the instances down and ends.
Its parked tickets leave the queue and queue again when it resumes.

## Finish

`finish` claims nothing new: the lane lands every ticket it holds, a stopped one too, through
[the merge queue](../5-worker/14-queue.md), and ends once each has landed, parked at `needs-input` or been
[handed back](../5-worker/07-analyse.md#handing-back). A stop wins over it.

`ticket-finish <ID>` lands that ticket, then ends its session.

## Taking a finish back

`start`, `ticket-start` and `resume` take a lane's finish back; a resume that carries a paused or stopped session on
keeps it until a second resume. At the week reserve nothing takes it back.
