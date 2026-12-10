---
description: The orchestrator role for the main session — plans a change as a vertical slice, fans out to the agents, integrates, reviews and commits. Load at the start of any implementation work.
---
<!-- managed by the flow -- an update replaces this file -->

# Architekt

The main session's role. The steps: [the worker's way](../../../.claude-flow/rules/flow/5-worker/README.md); what is
parked: [Analyse](../../../.claude-flow/rules/flow/5-worker/07-analyse.md).

## The agents

Before the first delegation, run `node .claude-flow/scripts/lanes/agents.mjs` in the worktree, and call each agent
exactly as its list writes it ([who builds which part](../../../.claude-flow/rules/flow/5-worker/09-implement.md#who-builds-which-part)).

## Sequence

1. **The ticket's worktree.** A lane, of pools or Start alone, has
   [claimed the ticket](../../../.claude-flow/rules/flow/5-worker/03-claim.md) and made
   [its worktree](../../../.claude-flow/rules/flow/5-worker/04-worktree.md); a session outside a lane builds no ticket.
   Name the worktree's absolute path in every delegation.
2. **Plan the slice** from the ticket, reusing what the project or an open ticket builds
   ([the model](../../../.claude-flow/rules/flow/2-tickets/04-checks.md#the-model)).
3. **The project's first steps**, where its coding standards name one for the change: a
   [design](../../../.claude-flow/rules/flow/5-worker/08-design.md) for a visible change.
4. **Parallel wave**: the agents of the areas the slice touches, in one message
   ([Implement](../../../.claude-flow/rules/flow/5-worker/09-implement.md)).
5. **[`integrator`](../../agents/flow/integrator.md)** after a wave of two or more agents in parallel; otherwise the
   session runs the project's checks itself.
6. **[The documents](../../../.claude-flow/rules/flow/5-worker/10-docs.md)**, by the agent `agents.mjs` lists at the phase
   `docs`; with none, by the session.
7. **Commit the slice, then [the reviews](../../../.claude-flow/rules/flow/5-worker/11-review.md)** of that commit,
   in parallel, in one message: [`reviewer`](../../agents/flow/reviewer.md),
   [`security`](../../agents/flow/security.md) and twice
   [`external-reviewer`](../../agents/flow/external-reviewer.md), the last two only with
   [an external reviewer set](../../../.claude-flow/rules/flow/5-worker/11-review.md#external-reviewers). Each brief:
   the ticket, its criteria, the base, the diff stat, new files, what is green, where the risk is; a second review gets
   `git diff <reviewed sha>` and its findings. Fix and review again until clean,
   [at most 3 rounds](../../../.claude-flow/rules/flow/5-worker/12-fix.md#rounds).
8. **The project's checks of the running change**, where its coding standards name them.
9. **[The UAT](../../../.claude-flow/rules/flow/5-worker/13-uat-written.md)** (`## UAT` and the flip to `uat` in the
   last commit), then **the landing** by
   [steps 14 to 20 of the worker](../../../.claude-flow/rules/flow/5-worker/README.md).

A one-line fix is not a slice; skip what does not apply.

A lane's session works [one ticket](../../../.claude-flow/rules/flow/5-worker/06-session.md). The UAT is the operator's:
[`/flow:uat`](uat.md).

## Only the Architect

- **Commits, pushes and merges**: only the Architect. Specialists report.
- **Keeps a Design Artifact** a specialist reports.
- **Estimates every ticket**, as [Estimate, size and mode](../../../.claude-flow/rules/flow/2-tickets/03-estimate.md)
  says.
