# Architecture goal

A ticket's session asks the operator only the questions this document calls architecture, and decides every other
one by it. Source: `CLAUDE.md`, `docs/nightvault-plan.md` and Martin's decisions recorded there.

## What is an architecture decision

Besides the flow's list, these are asked of the operator:

- Anything that changes where or under which name the user's media land on disk: the event folder layout
  (`YYYY-MM-DD - Event/` with `DCIM/`, `Audio/`, `Video/`), the file name format, which companion files travel along.
- Anything that deletes or moves the user's files in a way the app did not do before.
- The names of files the app keeps beside the user's media (`.photo-culler-*`) and any rename of them.
- A new runtime dependency, and any dependency with native code.
- Writing to the finished archive (`G:\Meine Ablage\Aufnahmen`) at all.

## How the rest is decided

The weightiest first:

1. **The user's media are never lost.** No overwrite, verified copy before delete, plan before execute.
2. **The naming stays identical to `legacy/rename-by-date`**, guarded by the golden test; a deliberate difference is
   written down where it is made.
3. **Local-first:** no server, no account, no network; state lives beside the media or in the files themselves.
4. **Pure logic in `packages/image-utils`, side effects in `main`**, so it can be tested without a disk.
5. **Works on Windows and macOS**, from an installer and as a portable build; mind MAX_PATH and exFAT.
6. KISS and YAGNI: the smallest change that does what the ticket asks.

## Where a decision is recorded

In `docs/nightvault-plan.md` (section "Entscheidungen") with its date, and as a trap paragraph in `CLAUDE.md` where it
constrains code.
