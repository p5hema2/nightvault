# Coding standards

How code is written in this project. The flow's skills and agents read it before they build anything. Source:
`CLAUDE.md` ("Architecture", "Conventions", the traps) and `docs/nightvault-plan.md`.

## Who builds which part

`paths.areas` is not set: the whole tree is one area, built by the ticket's session itself. The parts and where a
slice touches them:

- `packages/types` — the IPC contract and domain types. A new IPC channel is added in three files in this order:
  `packages/types/src/ipc.ts` (`IPC_CHANNELS` and `ElectronAPI`), `apps/desktop/src/preload/index.ts`,
  `apps/desktop/src/main/ipc-handlers.ts`.
- `packages/image-utils` — pure logic (scanner, naming, rename planner, tree, grouping, media) with its tests. New
  logic goes here whenever it can be pure; a new deep import needs an `exports` entry, and the renderer never imports
  the barrel.
- `apps/desktop/src/main` — fs, exiftool, dialogs, everything with side effects. A destructive operation is split into
  a plan step and an execute step.
- `apps/desktop/src/renderer` — React; `usePhotoStore.ts` is the state of the culling view. New screens (import,
  library) keep their state outside it.

## Everywhere

- TypeScript strict with `noUncheckedIndexedAccess`; no new `any`.
- Prettier: single quotes, semicolons, trailing commas, 100 columns, 2-space indent, LF (`.bat` files CRLF).
- Conventional commits (`feat:`, `fix(scope):`, `chore:`, …); one ticket per commit subject as the flow writes it.
- No native addons (CI refuses them); no network calls; the app works offline.
- User files are user data: a file is never overwritten (`O_EXCL` / no-replace rename), a copy is verified by a full
  MD5 before its source is deleted, and nothing is written to a camera card or to the finished archive on Google
  Drive except what the user asked for.
- The rules of `legacy/rename-by-date/doc/WINDOWS-SELFTEST.md` ("Nicht mehr verhandelbare Regeln") hold for every port
  of that tool: no `-m` on a FileName assignment, no `%-c` counters, paths to ExifTool only through a UTF-8 argfile.
- Comments say why, as the existing traps in `CLAUDE.md` do; a new trap found gets its paragraph there.

## The design source

A visible change follows its screen's draft in `docs/design/<screen>/` when there is one
([`docs/design/README.md`](../../../docs/design/README.md), `docs.designs`); else the existing components
(`RenamePanel`, `ExecutePanel` as the pattern for a plan/execute panel) and Tailwind classes, as today. A new screen
gets its draft there first. Either way it is measured against the ticket's acceptance criteria.
