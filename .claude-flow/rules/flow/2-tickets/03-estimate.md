---
kind: normative
purpose: The architect's rough estimate in W, the size band it gives, the mode a ticket runs at, and the control report.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Estimate, size and mode

Four fields of [the ticket](../../../schemas/ticket.schema.json) hold a ticket's effort: `estimate`, its size
`effort`, and the level, `mode` and `ultracode`. The estimate is rough and stays rough; it is no forecast. It serves two
things only: whether the ticket can still be started before the week stop, so the lanes stop safely before the weekly
limit, and a feel for its size. A lane skips a ticket whose estimate no longer fits up to the week stop; a claim by
hand only warns ([the usage check](../5-worker/02-usage-check.md#the-claim-check)).

## The estimate

The architect writes `estimate` when the ticket is filed or re-estimated, in W
([the unit](../5-worker/02-usage-check.md#w-and-the-readings)) at the level the ticket runs at; a level the operator
names re-prices it before the filing.
The architect asks which landed tickets this one most resembles and what they cost, and names them in the ticket's
prose. A miss is normal; estimates all low are not. Nothing learned from landed tickets enters an estimate by itself.

**Starting values.** A project with no landed ticket of similar work takes one of two sources and names it in the
prose: another project's control report the operator names, or this table, per scope the lower quartile, the median
and the upper quartile of the flow's first project's landed tickets at `high`, rounded. A task of several scopes takes
its main scope's row; a task at another mode is priced at it by judgement. Once the project has landed tickets of similar work, those are the comparables.

| Scope | small | typical | large |
| --- | ---: | ---: | ---: |
| `design` | 2 M | 3 M | 5.5 M |
| `security` | 2 M | 3.5 M | 5.5 M |
| `data` | 2 M | 9 M | 15 M |
| `infrastructure` | 2.5 M | 4.5 M | 7.5 M |
| `quality` | 1.5 M | 2.5 M | 4 M |
| `docs` | 1 M | 1.5 M | 3 M |
| `cross-cutting` | 2.5 M | 3.5 M | 5.5 M |
| `implementation` | 2.5 M | 4.5 M | 8 M |
| `poc` | 1.5 M | 2.5 M | 4 M, as `quality` |

## The size

`effort` is the estimate's band ([the table](02-statuses.md#the-values)); only the tools write it.

The size serves display and gates no claim.

## The mode

`mode` and `ultracode` are the level the ticket's lane session runs at; the project names its level once, `session`
of [its config](../../../schemas/config.project.schema.json), which a field the ticket leaves out takes. A ticket names
one only when the operator gave another level when filing it. Nobody asks for one, and no agent chooses one.

The lane opens the session at that level, whatever the executing person's own default.

## The control report

`worker.mjs usage` ends with it: per landed ticket the estimate against the actual, and per month and mode the median
ratio. A median well off 1 is a bias; whether the architect's instructions change is the operator's. It gates and
writes nothing.
