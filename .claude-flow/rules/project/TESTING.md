# Testing

Which command runs what. A session runs tests and builds only through the commands named here. Source: `CLAUDE.md`
("Commands", "Conventions"), `package.json`, `.husky/`, `.github/workflows/ci.yml`.

## The commands

All from the repository root.

| Command | Runs |
| --- | --- |
| `pnpm install --frozen-lockfile` | the dependencies; the flow's `setup` hook in a new worktree |
| `pnpm test` | Vitest in `apps/desktop` (main: `node`, renderer: `jsdom`), `packages/image-utils` and `packages/mock-card` |
| `pnpm typecheck` | `tsc` across all packages; strict with `noUncheckedIndexedAccess`, it can fail |
| `pnpm lint` | ESLint across all packages |
| `pnpm format:check` / `pnpm format` | Prettier check / write (Markdown is ignored) |
| `pnpm build` | electron-vite build of `apps/desktop` |
| `pnpm mock-card <card> <dir>` | writes a mock of a recorded card (`fixtures/cards/README.md`); what import tests and acceptances run on |
| `pnpm dev` | the Electron window with HMR, for looking at a change by hand |
| `pnpm --filter @photo-culler/desktop validate:builder` | validates `electron-builder.yml`; CI only |
| `pnpm --filter @photo-culler/desktop verify:path-order` | asserts on the built bundle that the userData redirect precedes electron-store; after `pnpm build`, CI only |

Pure logic belongs in `packages/image-utils` and is tested there; the naming golden file
(`packages/image-utils/src/__tests__/fixtures/naming-golden.ts`) is a contract with `legacy/rename-by-date` and is
regenerated only by re-running the Perl, never from the current output.

## The gate

`git_hooks.pre-push` runs on every path, the docs path included:

```sh
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

It does not write `docs` into `FLOW_GATE_RAN`, so every run counts as full. CI (`ci.yml`, macOS + Windows) runs the
same steps plus `validate:builder`, `verify:path-order` and the native-addon guard, but no longer on a push or pull
request: only by hand (Run workflow) and as the checks of a release (`DEPLOY.md`).

## The hook steps

- `pre-commit`: the flow's hook, then `pnpm exec lint-staged` (Prettier + `eslint --fix` on the staged files); a few
  seconds.
- `pre-push`: the flow's hook, then `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` (`.husky/pre-push`);
  under a minute with Turbo's cache.
- Never `--no-verify`.

## The local instance

None. nightvault is a desktop app without a server or a database: the `instance_*` and `sandbox_*` commands stay
`exit 0`. A change that needs the running app is looked at with `pnpm dev`.

## Screenshots

`paths.ui` is not set. A change to the renderer (`apps/desktop/src/renderer/`) describes what it changes on screen in
the ticket; a screenshot is not required.
