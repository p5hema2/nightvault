# Planning

How this project plans its work. The flow's skills read it as prose before they cut tickets or fill pools, and ask
the operator only for what it does not say. Source: Martin, 2026-12-10.

## How the work is cut

**Vertical.** A ticket is a feature end to end: its pure logic in `packages/image-utils` with tests, the main-process
side, the IPC channel and the screen, so that each landed ticket does something the user can try. A ticket is cut
smaller by narrowing what it handles (one kind of file, one step of the import), not by splitting it into layers.

## The pools

One shared pool for nightvault, taken by up to **three lanes at once** on Martin's machine (`limits.machine_lanes: 3`
in `config.local.yaml`). Tickets that build on each other say so in `depends`, so the lanes do not start them before
their base has landed.

## Designs and versions

A screen is built with its ticket, following its draft in `docs/design/<screen>/` when there is one
([`docs/design/README.md`](../../../docs/design/README.md), `docs.designs`), else the existing components
(`CODING-STANDARDS.md`, "The design source"). A new screen's draft is kept there before the ticket that builds it.

## Accepting a version

Martin accepts a block **against mock data**, not against real cards: mock cards built from the recorded structure of
the real ones (`fixtures/cards/`, see its `README.md`). Every acceptance criterion of an import ticket names the mock
card it is checked on. A ticket the block did not finish goes back to the backlog.
