# Deploy

Source: `CLAUDE.md` ("Release process").

## The environments

| Environment | Address | Deployed by |
| --- | --- | --- |
| GitHub Release (Windows nsis + portable zip, macOS dmg + portable zip, x64 + arm64) | https://github.com/p5hema2/nightvault/releases | the operator pushes a `v*` tag; `.github/workflows/build.yml` builds and publishes |

There is no server. The git tag is the only source of the version; `apps/desktop/package.json` stays `0.0.0-dev`.
Tags and releases are the operator's.

## What the code owes an older version

- The files beside the user's media written by older versions: `.photo-culler-results.json` (and its un-dotted
  legacy name) and `.photo-culler-thumbs/` are read as they are; a format change migrates on read and never deletes
  them.
- Ratings and rotation live in the image files and stay readable by other tools.
- Names produced by older versions and by `legacy/rename-by-date` are recognised as already renamed; a re-import of
  an already imported file is skipped, not duplicated.
- Settings in electron-store keep working after an update.
