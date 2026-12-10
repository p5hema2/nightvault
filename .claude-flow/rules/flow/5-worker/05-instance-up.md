---
kind: normative
purpose: The sandbox seam — a slot from the registry, the project's sandbox verbs, and the instance built for the ticket.
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Bring up the instance

Every ticket a lane starts gets an instance of its own, its sandbox: the running thing it is tried in. What it is, the
flow does not know; the project's testing rules (`docs.testing`) say. A worker runs one instance at a time: a queued
ticket's is down, and the lane takes the working session's down while a [parked](15-park.md#the-landing) ticket
lands.

## The seam

The flow owns slot and worktree; the project owns the sandbox, through the verbs below and the
[commands and hooks](../setup/05-config.md#commands-and-hooks) of `config.project.yaml`.

## The sequence

After the claim the start reserves a [slot](#the-slot) (`check`), runs `setup`, then `up n`; a failure rolls the start
back, a [stacked](04-worktree.md#stacking) one excepted. Every ticket starts with an instance.

## The slot

Slot 0 is the main checkout's; a worktree takes 1–99 from the registry.

## The verbs

Each verb is one command of `config.project.yaml`, run in the starting checkout with one argument appended: the slot
number, or a sandbox's name for `halt` and `remove`.

| Verb | Contract |
| --- | --- |
| `check n` | Exit 0: usable. Exit 1: passed over, the reason as the first line, which the start prints as `slot n passed over: <line>` (a clash with slot 0's ports, a port that cannot be bound on `127.0.0.1`). A port held only by a removed worktree's sandbox of that number does not count; a foreign one does. Any other exit, a signal or 15 s stops the start. |
| `up n` | Builds the sandbox fresh for the checkout the registry names for `n`, first removing one of the same name. Non-zero rolls the start back. |
| `ports n` | Prints `{"running": bool, "addresses": {<name>: <address>}}`, `running` `null` when unknown. Every address the flow shows comes from it, in its order; nothing works one out itself. |
| `down n` | Removes the containers and the volumes; exit 3: the sandbox belongs to another folder, a refusal; with the teardown's `--force` that sandbox is left standing and the slot forgotten. The [teardown](19-teardown.md) runs it. |
| `name n` (optional) | Prints the sandbox's name, exit 1 for none. |
| `halt <name>` (optional) | Takes the sandbox's containers down, its data kept. |
| `remove <name>` (optional) | Removes the sandbox's containers and data. |

`halt` and `remove`: exit 0, nothing left; else a line naming what is.
