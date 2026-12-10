---
kind: normative
purpose: How the flow's own files are written — present tense, one home per fact, about one A4 page — and a role never a name in every text the flow writes.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# How we write

These rules hold for the flow's own files, not a project's documents; the last also holds for what the flow writes
into a project's ticket or document.

- **Present tense, the current state only.** No dates, no "since", no "the operator decided", no story of how it came
  to be, no clause for a layout that no longer exists.
- **The why lives in the ticket's work log.** `git log` has the rest.
- **Every fact once.** It has one home; elsewhere at most a link, where a reader needs it.
- **As short as it can be.** About one A4 page (about 500 words) a file. The generated index is a list and may run
  longer. A guide says what to do. How a flow script decides is in the flow's rules ([index](INDEX.md)); how it is
  called, its verbs, flags, parameters and exit codes, is in the JSDoc on top of it, not in Markdown.
- **A role, never a name.** The flow's text, and every text the flow writes into a ticket or a document (an answer, a
  record, a stamp, a status note on a flip), names a role, [the operator or the
  user](5-worker/07-analyse.md#who-decides-what), or only a date, never a person, and "they" for either. A quote
  keeps its words and date, its speaker named by role.

The work log is a record and keeps its dates.
