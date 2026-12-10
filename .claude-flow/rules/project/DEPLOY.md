# Deploy

Source: `CLAUDE.md` ("Release process").

## The environments

| Environment | Address | Deployed by |
| --- | --- | --- |
| GitHub Release (Windows nsis + portable zip, macOS dmg + portable zip, x64 + arm64) | https://github.com/p5hema2/nightvault/releases | a merged change of `version` in `releases.yml`; `.github/workflows/build.yml` checks, builds, tags and publishes |

There is no server. `releases.yml` (`version`, `commit`) is the only source of the version;
`apps/desktop/package.json` stays `0.0.0-dev`. A release is the operator's: asked for by them, its entry written by a
session in a ticket and landed by a pull request like any change. The workflow creates the tag `v<version>` itself,
after the checks and the packaging passed; nobody pushes a tag by hand. GitHub Actions runs on no other push and no pull
request: the gate is the check of every merge, and `ci.yml` runs on demand (Run workflow). How it decides:
`CLAUDE.md`, "Release process".

## What the code owes an older version

- The files beside the user's media written by older versions: `.photo-culler-results.json` (and its un-dotted
  legacy name) and `.photo-culler-thumbs/` are read as they are; a format change migrates on read and never deletes
  them.
- Ratings and rotation live in the image files and stay readable by other tools.
- Names produced by older versions and by `legacy/rename-by-date` are recognised as already renamed; a re-import of
  an already imported file is skipped, not duplicated.
- Settings in electron-store keep working after an update.
