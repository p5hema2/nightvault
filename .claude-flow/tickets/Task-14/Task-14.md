---
id: Task-14
title: 'Design drafts kept in docs/design and named in the project rules'
scope: [docs]
type: feature
status: uat
prio: P1
target_version:
milestone:
released_in:
effort: XS
estimate: 1500000
depends: []
touches: [docs/design, .claude-flow/config.project.yaml, .claude-flow/rules/project/CODING-STANDARDS.md, .claude-flow/rules/project/PLANNING.md, .claude-flow/tickets/Task-13, .prettierignore]
created: '2026-12-11T22:36+01:00'
statusdate: '2026-12-11T22:51+01:00'
touched: '2026-12-11T22:52+01:00'
---

# Task-14 · Design drafts kept in docs/design and named in the project rules

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

The approved import-screen design sits in Task-13's ticket folder, `.claude-flow/tickets/Task-13/design/`
(`Main.dc.html`, `BRIEF-3.md`, `BRIEF.md`), filed with Task-13 on 2026-12-11; the live draft is the Design Artifact
https://claude.ai/artifact/S1eK7bewGkw7T4TBdA98FQ. The project rules know no design files:
`.claude-flow/rules/project/CODING-STANDARDS.md:35-38` ("The design source") says "There are no design files", and
`.claude-flow/config.project.yaml` names no `docs.designs`, the role the flow's design step reads
(`.claude-flow/rules/flow/5-worker/08-design.md`: "a draft the project keeps, or a new one, made and kept as its design
drafts say (`docs.designs`)"). Task-13's Developer Notice calls its draft "the exception, kept in the ticket's folder".

Martin asked on 2026-12-11: "Das Design auch bitte lokal ablegen und in den Projektregeln auf diesen Design-Ordner
verweisen."

## User Story

As Martin, I want the project's design drafts kept in one folder of the repository and named in the project rules, so
that every lane building a visible change finds its screen's approved draft without knowing which ticket filed it.

## Acceptance Criteria

- **`docs/design/` holds the project's design drafts, one folder per screen.** The import screen's draft moves from
  `.claude-flow/tickets/Task-13/design/` to `docs/design/import/` (`Main.dc.html`, `BRIEF-3.md`, `BRIEF.md`, byte for
  byte, by `git mv`), with a `README.md` there saying: the artifact link
  https://claude.ai/artifact/S1eK7bewGkw7T4TBdA98FQ; that `BRIEF-3.md` is the approved round (Martin, 2026-12-11);
  that `BRIEF.md` holds the domain rules given to the designer; and that `Main.dc.html` is the artifact's component,
  with mock data.
- **`docs/design/README.md`** says where drafts live and how a new one is kept: one folder per screen, holding the
  approved sketch or brief plus the Design Artifact's file and its link; a new round replaces the files, git keeps the
  history.
- **`.claude-flow/config.project.yaml` names it:** `docs.designs: docs/design/README.md`, in the `docs:` block with
  the schema's comment line like the other roles.
- **CODING-STANDARDS.md "The design source"** says: a visible change follows its screen's draft in
  `docs/design/<screen>/` when there is one, else the existing components (`RenamePanel`, `ExecutePanel`) and
  Tailwind classes as today; a new screen gets its draft there first. "There are no design files" goes.
- **Task-13 points to `docs/design/import/`** (its Intro and Developer Notice links, relative from the ticket file)
  instead of its own `design/` folder, which goes; its sentence about the exception goes with it.
- **The gate stays green:** `.prettierignore` names `docs/design/`, so no prettier run (the commit hook's, an
  editor's) rewrites the artifact's file; `pnpm format:check`, `pnpm lint` and `check-tickets.mjs` pass.

## Demarcation

Touches: `docs/design/` (new), `.claude-flow/config.project.yaml` (one role), the one section of
`CODING-STANDARDS.md`, Task-13's links and its `design/` folder, `.prettierignore`. Not touched: the design itself (no
byte of the three files changes), any code, the artifact, Task-13's acceptance criteria and estimate, the flow's own
rules.

## Developer Notice

**Model:** the existing `docs:` roles of `.claude-flow/config.project.yaml` and their comment lines (the schema's
`designs` description: "where the design drafts live and how a new one is kept"); the prose form of the project's
rules in `.claude-flow/rules/project/`. No code model.

- `docs/` today holds only `nightvault-plan.md`.
- `pnpm format:check` and `pnpm lint` run per package over `src/` only, so `docs/design/` lies outside both already;
  the risk is the `pre-commit` lint-staged step (`package.json`: `*.{json,yml,yaml,md,css}` → `prettier --write`),
  which `.prettierignore`'s `*.md` covers for the briefs. The `docs/design/` entry keeps the `.dc.html` and anything a
  later round adds as they came from the artifact.
- The Task-13 edit changes a `todo` ticket's prose, not its claim; it lands in this ticket's commits.

**Estimate:** 1.5 M W at `high`, size XS. No docs ticket has landed yet; the smallest landed ticket is Task-8 (the
release workflow, 3 M estimated, 2.5 M actual), which changed code and a workflow, so this is less. The flow's
starting table's `docs` typical row is 1.5 M.

## UAT

**What to do:** nothing in the app changes. Open `docs/design/README.md` and `docs/design/import/README.md`; open
`.claude-flow/rules/project/CODING-STANDARDS.md` at "The design source", `PLANNING.md` at "Designs and versions", and
Task-13's Developer Notice. Run
`node .claude-flow/scripts/tickets/check-tickets.mjs` and `pnpm format:check`.

**What is correct:** both READMEs say what the criteria name, with the artifact link; `docs/design/import/` holds the
three files unchanged; the coding standards point to `docs/design/<screen>/`; `config.project.yaml` names
`docs.designs: docs/design/README.md`; Task-13's links open the files in `docs/design/import/`, and
`.claude-flow/tickets/Task-13/design/` is gone; both commands pass.

**What would be wrong:** a draft left in Task-13's folder or copied rather than moved; a broken link in Task-13; a
changed byte in the three files; the coding standards still saying there are no design files.

## Needs input

## Work log

### 2026-12-11 — drafts moved to docs/design, rules point there

- `git mv .claude-flow/tickets/Task-13/design docs/design/import`: the three files' sha256 identical before and after
  (`BRIEF-3.md` ac6a5f46…, `BRIEF.md` 4bcb38bf…, `Main.dc.html` 5e7f1e65…); `docs/design/README.md` and
  `docs/design/import/README.md` written.
- `docs.designs: docs/design/README.md` with the schema's comment line; `readFlowDocs` returns it.
- CODING-STANDARDS.md "The design source" rewritten; Task-13's Intro and Developer Notice link to
  `docs/design/import/` (each link resolved from the ticket's folder), its exception sentence gone; no other line of
  Task-13 named `design/`.
- `.prettierignore` names `docs/design/`. Built by the session itself: `agents.mjs` lists no area agent.
- Green: `check-tickets.mjs` (14 tickets), `pnpm format:check`, `pnpm lint`, `prettier --check docs/design`.

### 2026-12-11 — review round 1 of 8848bd0: one finding, fixed

- `reviewer` on 8848bd0: one finding — `PLANNING.md` "Designs and versions" still said "There are no separate
  designs", contradicting the new design source. Not in the Demarcation, but the same rule this ticket rewrites, in the
  project's rules (not the flow's): rewritten to point to `docs/design/<screen>/` (`docs.designs`), and `touches`
  names the file. Everything else the reviewer checked clean: the three blobs identical (R100), every link resolves,
  no reference to the old folder left, Task-13's criteria and estimate untouched.
- `security` on 8848bd0: no finding (the draft's only outside references are its absent `support.js` and Google
  Fonts, it never reaches the packaged app, and the moved files expose nothing not already on `origin/main`). No external reviewer is configured (`external-review.mjs --list`, exit 3).

### 2026-12-11 — review round 2 of b9e1647: clean, two optional points taken

- `reviewer` on b9e1647: no defect. Taken anyway: PLANNING.md now points to the design source instead of repeating it
  (one rule, one place), and the UAT names PLANNING.md, since the Demarcation predates it.

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

| Run | Agent | Description | Workflow | Model | Effort | Account | Pricing | Calls | Input | Cache write 5m | Cache write 1h | Cache read | Output | Web search | Web fetch | API time | Active time | From (UTC) | To (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| f9ef734e-51a1-425c-9fa4-b0435f9dc83e | main | Task-14 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 27 | 60 | 0 | 138,336 | 3,129,822 | 11,046 | 0 | 0 | 0:02:28.321 | 0:02:41.010 | 2026-12-11 21:48:10 | 2026-12-11 21:51:58 |
| a5770f3a98de2b808 | reviewer | Review Task-14 slice | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 7 | 14 | 62,138 | 0 | 341,600 | 3,515 | 0 | 0 | 0:00:41.769 | 0:00:43.727 | 2026-12-11 21:49:50 | 2026-12-11 21:50:25 |
| a2aec3e24f842a6e6 | security | Security review Task-14 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 8 | 16 | 57,007 | 0 | 379,600 | 4,051 | 0 | 0 | 0:00:51.629 | 0:00:54.782 | 2026-12-11 21:49:55 | 2026-12-11 21:50:43 |
| a720c9b341f6d66ed | reviewer | Review round 2 Task-14 | — | claude-opus-5-5 | high | d89259d46c805f58 | — | 6 | 12 | 53,540 | 0 | 263,832 | 3,003 | 0 | 0 | 0:00:37.065 | 0:00:38.707 | 2026-12-11 21:51:02 | 2026-12-11 21:51:34 |
| **Total** |  |  |  |  |  |  |  | 48 | 102 | 172,685 | 138,336 | 4,114,854 | 21,615 | 0 | 0 | 0:04:38.784 | 0:04:58.226 | 2026-12-11 21:48:10 | 2026-12-11 21:51:58 |
