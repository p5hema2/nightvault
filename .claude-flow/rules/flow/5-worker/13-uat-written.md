---
kind: normative
purpose: 'The ticket gets its ## UAT, screenshots and publish steps, and is flipped to uat in its last commit.'
tier: lookup
---
<!-- managed by the flow -- an update replaces this file -->

# Write the UAT and close the ticket

When the [last review round](12-fix.md) is clean, the session writes the ticket's `## UAT` in the form of
[the ticket template](../2-tickets/example-ticket.md#uat-and-needs-input): what to do, what is correct, what would be
wrong. A change the project shows in screenshots (its testing rules, `docs.testing`) carries them
([a ticket's files](../2-tickets/example-ticket.md#a-tickets-files)); a change to a path of `paths.ui`
([the config](../../../schemas/config.project.schema.json)) is not flipped without one. Then it flips the ticket to
`uat` in the branch's last commit, and the ticket goes on to the merge slot
([Queue for the merge slot](14-queue.md)).

## A result that leaves the machine

A result is published once any of it reaches a service off the machine (a page, a shared document, slides, a mail), even
where only its owner can see it. **The lane publishes nothing of it**, no draft and no private preview: publishing is
the operator's word. The lane builds and checks the result up to the point of publishing;
[the UAT](../6-acceptance/03-uat.md#publishing) publishes it. The flow's own steps on the way (the push, the pull
request, a design draft, a review) are not the result.

- **The result is files in the repository**, on the ticket's branch, checked on the machine, the work log saying how.
- **Its criteria name the result ready to publish**, never published: a criterion only a publish meets would leave the
  lane nothing to deliver.
- **A `**Publish:**` block opens its `## UAT`**, one bullet per step: what goes out, the file it is made from, where
  it goes (a shared document, a page, a mail and to whom) and who can see it there. A step already out carries its
  mark ([the walk](../../../../.claude/commands/flow/uat.md#a-result-that-leaves-the-machine)). This step keeps the
  block current, with the paths of the files built and the marks of the steps out.
