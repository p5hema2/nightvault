---
kind: normative
purpose: One ticket's way, from the take to the end mark, in the order the lane and its session run the steps.
tier: nice
---
<!-- managed by the flow -- an update replaces this file -->

# The worker

One ticket's way, from the take to the end mark. The [lane](../4-lanes/01-lane.md)'s runner takes the ticket, claims it
and readies it, then opens one session for it (steps 1 to 6). The session builds the ticket in the role of
[`/flow:architekt`](../../../../.claude/commands/flow/architekt.md) (7 to 13) and lands it (14 to 20). After the end
mark the lane closes the session's pane and takes its next ticket. A ticket that cannot go on ends cleanly
([Analyse](07-analyse.md#when-the-ticket-cannot-go-on)). What the session leaves at `needs-input` or `uat` goes to the
operator's walks ([Answers and acceptance](../6-acceptance/README.md)).

```mermaid
flowchart TD
  subgraph RUNNER["the lane's runner"]
    TAKE["1 Take the ticket"]
    USAGE["2 Check the account's usage"]
    CLAIM["3 Claim the ticket"]
    WT["4 Make the worktree"]
    UP["5 Bring up the instance"]
    SESS["6 Write the brief, open the session"]
  end
  subgraph SESSION["the ticket's session, as /flow:architekt"]
    AN["7 Analyse"]
    DES["8 Design<br/>a visible change"]
    IMP["9 Implement"]
    DOCS["10 Write the documents"]
    REV["11 Review"]
    FIX["12 Fix and review again<br/>at most 3 rounds"]
    UATW["13 Write the UAT<br/>flip to uat"]
    Q["14 Queue for the merge slot"]
    subgraph SLOT["the merge slot"]
      GATE["16 Rebase and gate"]
      PR["17 Push and open the pull request"]
      MERGE["18 Merge and release"]
    end
    TEAR["19 Tear down"]
    ENDM["20 End the session<br/>the end mark"]
  end
  PARK["15 Park<br/>the session ends parked"]

  TAKE --> USAGE --> CLAIM --> WT --> UP --> SESS --> AN
  AN --> DES --> IMP --> DOCS --> REV --> FIX --> UATW --> Q
  Q -->|"first in line"| GATE
  Q -->|"behind another line"| PARK
  PARK -.->|"meanwhile"| TAKE
  PARK -->|"its line is first:<br/>the lane readies the landing,<br/>resumes the session"| GATE
  GATE --> PR --> MERGE --> TEAR --> ENDM
  ENDM -->|"the lane closes the pane,<br/>takes the next ticket"| TAKE
  AN -.->|"a person must answer, supply or do:<br/>flipped to needs-input"| Q
  FIX -.->|"findings left after 3 rounds:<br/>flipped to needs-input"| Q
  AN -.->|"waits for another ticket"| ENDM
  GATE -.->|"another ticket's red: needs-input"| ENDM
```

1. [Take the ticket](01-take.md)
2. [Check the account's usage](02-usage-check.md): a claim only below the reserve line; a lane's estimate must fit up
   to the week stop.
3. [Claim the ticket](03-claim.md)
4. [Make the worktree](04-worktree.md)
5. [Bring up the instance](05-instance-up.md)
6. [Write the brief, open the session](06-session.md)
7. [Analyse](07-analyse.md)
8. [Design](08-design.md)
9. [Implement](09-implement.md)
10. [Write the documents](10-docs.md)
11. [Review](11-review.md)
12. [Fix and review again](12-fix.md): at most 3 rounds, then `needs-input`.
13. [Write the UAT and close the ticket](13-uat-written.md)
14. [Queue for the merge slot](14-queue.md)
15. [Park](15-park.md)
16. [Rebase and gate in the slot](16-slot-and-gate.md)
17. [Push and open the pull request](17-pull-request.md)
18. [Merge and release](18-merge.md)
19. [Tear down](19-teardown.md)
20. [End the session](20-end.md)
