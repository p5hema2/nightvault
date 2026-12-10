---
kind: normative
purpose: The project's checks, then the reviews of the committed slice in parallel — the reviewer, the security agent and, with an external reviewer set, two external calls.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Review

The session reviews its slice in the ticket's worktree.

1. **The project's checks** run first, as its testing rules say (`docs.testing`).
2. **The reviews** of the committed diff, on every slice, the two external calls only with an
   [external reviewer](#external-reviewers) set
   ([`/flow:architekt`](../../../../.claude/commands/flow/architekt.md#sequence)):
   - the [`reviewer`](../../../../.claude/agents/flow/reviewer.md) over code and documents;
   - the [`external-reviewer`](../../../../.claude/agents/flow/external-reviewer.md) with one specific question on
     the riskiest call of the diff;
   - the [`security`](../../../../.claude/agents/flow/security.md) agent, by its checklist;
   - the `external-reviewer` as the security call, with the same checklist, every secret and every piece of personal
     data redacted before the diff leaves.

The work log names the reviews and the sha they read. Their findings are [fixed and reviewed again](12-fix.md),
at most 3 rounds.

## External reviewers

The person names them, not the project, under `external_reviewers` in `.claude-flow/config.local.yaml` in the main
checkout, a file that is never committed, in the shape of [its schema](../../../schemas/config.local.schema.json); no
other file is read. The session runs `node .claude-flow/scripts/lanes/external-review.mjs --list` itself once; at its
exit 3 (no key, or `[]`) there is none: it starts no `external-reviewer` agent, its work log says none is configured,
and every slice goes on with the two internal reviews.

The flow ships one ready-made, `agy` ([`/flow:agy`](../../../../.claude/commands/flow/agy.md)), which reviews only
where these lines stand, the model one `agy models` lists; the init writes them commented out into a missing
`config.local.yaml` that git ignores:

```yaml
external_reviewers:
  - name: agy
    command: node .claude-flow/scripts/lanes/agy.mjs --model gemini-4-neon-xhigh
```

## Asking them

`node .claude-flow/scripts/lanes/external-review.mjs` asks the reviewers in turn, the prompt on stdin, and prints each
answer or why it failed; its head says how to call it. The agent asks only through it.
