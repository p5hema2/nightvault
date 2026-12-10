---
kind: normative
purpose: The push with lease after a green gate, the pull request, and the squash subject checked before the merge.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Push and open the pull request

In the merge slot, after [a green gate](16-slot-and-gate.md), the session pushes the ticket's branch, opens its pull
request and checks the squash subject; then it [merges](18-merge.md).

## The push

- **It forces with a lease**, on the branch's own name only:
  `git push --force-with-lease --force-if-includes -u origin HEAD`. Never `--force`, and never to the base branch,
  which [the `pre-push` hook](../setup/07-git-hooks.md#pre-push) refuses.
- Of a ticket's branch, only [the needs-input push](07-analyse.md#the-code-kept-at-needs-input) skips every check
  ([what pushes with `--no-verify`](../setup/07-git-hooks.md#pre-push)); a push of tickets alone takes the ticket check
  in place of the gate.

## The pull request

`gh pr create --fill` opens it from the branch's commits.

## The squash subject

A ticket's branch lands as one squash commit. Its subject is the ticket's main commit subject, in the form of
[the commits](09-implement.md#commits).

`node .claude-flow/scripts/gate/rebase.mjs --check --subject "$SUBJECT"` checks the subject's form and that the branch
still lands as gated; a refusal names what to do. No length is refused.
