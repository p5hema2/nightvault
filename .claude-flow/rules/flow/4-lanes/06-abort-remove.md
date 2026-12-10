---
kind: normative
purpose: Abort throws a lane's or a ticket's work away after naming the losses; remove takes a lane away.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Abort and remove

`worker.mjs abort` throws a lane's work away, `ticket-abort <ID>` one ticket's. There is no way back:
[pause](04-pause-resume.md) and [stop](05-stop-finish.md) keep everything. `remove` takes a lane away.

## Abort

- **A session runs it** from the main checkout. It first names the losses (commits `origin` lacks, uncommitted
  files, the branch on `origin`, an open pull request) and changes nothing.
- **The operator answers.** The session asks one question per lane, the losses in it, with four answers: abort,
  finish, stop, pause. Abort gets no recommendation. Only on the operator's **abort** does the session run it again
  with `--yes --listed=<key>`; `--yes` skips the question, never the list. A refusal is reported; nothing is removed
  by hand.
- **What goes**: the branch on `origin`, the instance, the worktree, the local branch and the claim; the base branch
  is never written, so the ticket reads `todo` or `reopened` again.

## One ticket

`ticket-abort` aborts one ticket: its own worker's, one a lane of this machine holds alone (the lane goes on), or one
whose start still runs. What it refuses is in the JSDoc of `worker.mjs`.

## Remove a lane

`worker.mjs remove lane-<n>` takes a lane's runtime files and tmux window away; the pools it names stay. Only a
lane of the pools has the verb, because a ticket's worker ends with its ticket.

- **Idle and holding nothing**, it goes at once, and its number is free for **+ Lane**.
- **Running, holding parked tickets or finishing**, it is set to finish and marked "being removed"
  (`<lane>.removing.json`): it lands what it holds, takes nothing new, then goes by itself. One that does not run is
  started to land it.
- **Paused or stopped**, nothing changes: it lists the tickets as an abort does, with two answers: `--resume` resumes
  them and then removes, `--abort --yes --listed=<key>` aborts them and removes at once.
