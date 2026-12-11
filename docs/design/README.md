# Design drafts

The project's design drafts live here, **one folder per screen** (`docs/design/<screen>/`). A visible change follows
its screen's draft when there is one (`.claude-flow/rules/project/CODING-STANDARDS.md`, "The design source"); a new
screen gets its draft here first.

A screen's folder holds:

- the approved sketch or brief of the round that was accepted;
- the Design Artifact's file, as it came from the artifact;
- a `README.md` with the artifact's link and what each file is.

A new round **replaces** the files in place; git keeps the history, so no round is kept beside another.

The files stay byte for byte as they came: `.prettierignore` names `docs/design/`, so no prettier run rewrites them.

| Screen | Folder |
| --- | --- |
| Import | [`import/`](import/README.md) |
