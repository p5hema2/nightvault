---
kind: normative
purpose: The findings are fixed and the fixes alone reviewed again until clean, at most 3 rounds; findings left park the ticket at needs-input.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Fix and review again

## The second review

The fixes alone go back to the reviews whose findings they answer (the narrow brief of
[`/flow:architekt`](../../../../.claude/commands/flow/architekt.md#sequence)).

## Rounds

A round is one fix and its second review. The rounds go on until a second review is clean, at most 3; a clean one sends
the ticket on to [its UAT](13-uat-written.md).

Findings open after the third round park the ticket at `needs-input`, each as a question
([the code kept](07-analyse.md#the-code-kept-at-needs-input)).
