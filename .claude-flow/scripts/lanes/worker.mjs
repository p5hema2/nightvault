#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Starts, steers and reports the lanes of this machine. A lane runs lane.mjs in the tmux window <project>-<lane id>
 * and works the pools of its list in order, one ticket at a time. The operator runs it in the main checkout; stopped
 * is run by a lane's session. runtime/ is .claude-flow/runtime/.
 *
 * <lane id>  lane-<n>, a lane of the pools, or ticket-<id>, the lane of one ticket.
 * <block>    a block name or its unique prefix, one quoted argument.
 * <names>    ticket IDs and block names, in the order given.
 *
 * Lanes and pools
 *   start [<lane id>] [--model <model>]
 *     Inside tmux. With no name it starts every lane defined here, in lane order, within the machine's and the
 *     account's limits. <lane id> starts that lane, which needs a pool. Any other name is refused: a pool is made with
 *     pool and put into a lane's list with assign. --model goes to every session (default opus). A lane
 *     counts as started once it took its first step; one that ended at once exits 1. A lane past a limit, or at the
 *     week reserve with no work in hand, is refused. A lane whose session still runs in its pane gets its runner
 *     in a pane split above that session, and the window takes the lane's name.
 *   name <lane id> '<text>'  Sets the lane's display name; an empty text removes it.
 *   pool                     Lists every pool with its entries and its lanes.
 *   pool <name> [replace|append|prepend|insert-at <n>|remove] <names…>
 *     States or edits the pool on the coordination branch; replace is the default and creates it. A lane reads its
 *     pools at every claim.
 *   pool <name> --clear
 *     Removes the pool; this machine's lists follow.
 *   assign <lane id> [replace|append|prepend|remove] [<pool>…]
 *     Sets or edits the lane's list; replace with no pool empties it. A ticket in work is not changed.
 *   lane <block>             Prints the lanes that work the block; exits 1 when none does.
 *   start, name, pool and assign refuse a call wrong by its words alone (an option, a name's form, a missing or
 *   repeated word: poolCallError, then editLanePools of pools.mjs) before anything reads the pools, the coordination
 *   branch or origin; the refusals the pools decide are listed in pools.mjs.
 *
 * Steering: [<lane id> | <block>] is one lane or the block's lanes; with neither, every lane of this machine, and
 * one lane's failure does not stop the others. pause and stop leave the session that holds the merge slot alone.
 *   pause [<lane id> | <block>]
 *     Freezes the running commands of every ticket in work of the lane and takes their instances down.
 *   resume [<lane id> | <block>]
 *     Carries a paused lane on, reopens a stopped session with claude --resume, or takes a finish back. With no lane
 *     it resumes the lanes up to the limits; a named lane past a limit is refused.
 *   stop [<lane id> | <block>]
 *     Asks every session of the lane to commit once and end; its tickets stay wip. A paused session is refused.
 *   finish [<lane id> | <block>]
 *     Writes runtime/finish-<lane id>: the lane lands every ticket in work, starts nothing new and ends. A named
 *     paused lane is refused; without a name it is skipped.
 *   abort [<lane id> | <block>] [--yes --listed=<key>]
 *     Run outside every lane's session. Prints what would be lost and its key, then asks on a terminal; on `abort`
 *     the session ends and worktree, instance, branch and claim go. --yes skips the question and needs
 *     --listed=<key> of the one lane's list that was answered; a list that changed is refused.
 *     It reads the claims strictly (openClaims strict: a failed --claims refuses). A lane's list: its claims on
 *     origin, the ticket its session names when a claim or a worktree here has it, and its claims left behind, a
 *     branch --claims judged landed, deleted on origin with a lease on the judged tip, locally when it holds no more,
 *     its TICKET-CLAIMS.json entry kept while another branch claims the ticket. Per ticket it prints the commits origin
 *     lacks, the files git status names, the origin branch with the commits the base lacks, an open pull request,
 *     and `listed as <key>`, the key `<tickets and tips>-<all listed>`. Before the lane ends (endLane) the tickets and
 *     tips are read again (ls-remote for origin) against the first part; before the removal everything, uncommitted
 *     files included, against the whole key. The removal is teardownWorktree with force and no merge check.
 *     A worktree's mark is read from .git/worktrees/ when its folder is gone.
 *   remove lane-<n> [--resume | --abort --yes --listed=<key>]
 *     Removes the lane: at once when it holds nothing, after its last landing when it works. A paused or stopped
 *     lane takes one answer: --resume carries its tickets on first, --abort aborts them and removes it at once.
 *   stopped  A session's report that its stop commit is made.
 *
 * One ticket, in its own lane ticket-<id>
 *   ticket-start <ID> [--model <model>]
 *     Inside tmux. Start alone: claims a todo or reopened ticket, or resumes its own claim. It asks nothing: past the
 *     machine's or the account's lane limit or at the week reserve it starts with a `warning:` line naming each, and
 *     its claim goes ahead past the reserve lines and the fit (ticket-start.mjs).
 *   ticket-pause <ID> | ticket-resume <ID> [--beyond-limit] | ticket-stop <ID> | ticket-finish <ID>
 *     As pause, resume, stop and finish, for that ticket; ticket-resume takes no finish back.
 *   ticket-abort <ID> [--yes --listed=<key>]
 *     As abort. A ticket a lane of this machine holds is aborted alone; the lane goes on. Refused while the ticket
 *     lands or another worktree is stacked on it.
 *     Alone: the ticket's only open claim, over all lanes and branches, is a lane-<n>'s of this machine. Landing is
 *     its landing session running, its line holding the slot (or a queue that cannot be read), or a gate or
 *     `gh pr merge` in its worktree; all is checked again right before the removal. It never calls endLane, signals
 *     the runner or releases --all: it marks a parked record `held: aborting`, writes the ticket to
 *     runtime/<lane>.aborted.json while the runner runs (the runner skips it until the lane starts again, writes no
 *     <id>.reopen.json and claims no replacement when finishing), thaws and closes the ticket's pane, ends its take and
 *     releases its line with merge-slot.mjs release --ticket (a failed release removes nothing), then removes the list
 *     and drops the parked record.
 *     A ticket whose start runs (runtime/<lane>.ticket-start.json): it lists `its start runs (<step> since <time>,
 *     ticket-start.mjs pid <pid>)` with a key of ticket, pid, branch and folder. With --yes it reads the mark again
 *     (`its start has ended meanwhile` removes nothing), takes the pid as the start only when it runs ticket-start.mjs
 *     naming the ticket and began no later than the mark, writes the ticket to <lane>.aborted.json, freezes the tree
 *     (SIGSTOP, read again until no new process), kills it (SIGKILL, the start last) and waits up to 30 s. A process
 *     list that cannot be read, a tree that does not hold still or a process left removes nothing; the .aborted.json entry
 *     is taken back when nothing was signalled. It then unlocks and removes the worktree, runs down for its slot, and
 *     drops the local branch, the claim line and the origin branch only when that holds nothing but this start's
 *     claim commit, else names --release and ticket-takeover; the mark goes last. A gone start's mark is handled the
 *     same without a signal, unless a session, a parked record or another lane's claim or worktree has the ticket.
 *     ticket-start.mjs --adopt writes no mark and is refused while it runs.
 *   ticket-takeover <ID> [--adopt | --discard]
 *     Shows another worker's claim of the ticket; --adopt takes it over, --discard drops its branch and claim.
 *   ticket-tell [--inbox] <ID> <text>
 *     Types the text into the ticket's running session through the guard (tellSession); with none, or with
 *     --inbox, leaves it as a bound line in its lane's inbox, else in runtime/ticket-<id>.md.
 *
 * Inboxes, reports and upkeep
 *   tell <all|lane-<n>> [--ticket <ID>] <text>
 *     Appends a dated line to runtime/all.md or runtime/<lane>.md, which each new session reads, and prints the
 *     file. With --ticket the line is bound, `- <date> (for <ID>): <text>`, and goes when that ticket lands.
 *   status [<block>] [--json]
 *     The blocks, lanes and tickets with claims, limits, loads, merge queue and usage; without a block also the
 *     orphaned folders, the inboxes and the flow-code stamps. --json prints the lanes' reading as data.
 *     The limit lines: the account type and whether it was read, both limits with their source, the effective one,
 *     the active tickets here and the lanes on the account, each other host with its count and the age of its beat,
 *     the lanes that wait only for parked tickets apart and not counted. Under `Lanes -- feed, and each ticket with
 *     its state` each lane with its display name, its feed (`section`; `list` as `v1.2 → backlog` or `no pool`;
 *     `ticket`), each ticket's state and its load: the `Load (CPU · memory)` column of a block of this
 *     machine and beside each single-ticket lane, measured once by measureLoads of lib/loads.mjs (one docker ps, one
 *     docker stats --no-stream, the processes read before and after), marked `over <n> GB and <n> % CPU` past the
 *     load warning and no mark when none is set. `gate:` names the running gate's ticket, lane and nice,
 *     and whether it runs ahead of the other lanes' busy work (a process at 5 % CPU or more, BUSY_CPU of loads.mjs).
 *     --json: per lane feed, displayName, pools (its list), poolName (its first pool that exists), start and tickets; pools beside lanes; limits (warning among them); loads (gates
 *     among them); finished per block.
 *   usage [--json] [--no-probe] [--week-total <W>] [--claims-stdin] [--report-of <dir>]
 *     The usage block of status. A reading older than 10 minutes is renewed by a one-word Haiku call unless
 *     --no-probe. --json: the block as data, the facts status prints from (usageFacts) mapped by usageReport, the
 *     week's line as `weekLine`, every account as `accounts` with `line` and `cut`. --week-total states the account's
 *     week total, a rough value that is never measured (a whole number, or millions with M). --claims-stdin takes the
 *     open claims as a JSON array of {id, branch, lane} on stdin and runs no git or gh, with no control report; else
 *     the claims come from ticket-start.mjs --claims. --report-of <dir> prints only the control report of that
 *     checkout.
 *   reserved [drop <ID>]
 *     Lists the lines of RESERVED with their state. drop takes out the line of a number that never became a ticket,
 *     in one coordination commit; the highest stays as a "(dropped)" mark. Refused for a ticket on origin.
 *   beat [--log]  Writes this machine's running lanes and usage to the coordination branch.
 *   sweep [--inboxes]
 *     Removes the inboxes nobody reads and the lines of landed tickets, then removes the folders next to the main
 *     checkout whose ticket is through and that no branch, claim or session holds. --inboxes: the inboxes only.
 *     Exits 1 when a folder is left, or with --inboxes when the inbox sweep fails.
 *
 * Exit codes: 0 done. 1 failed or refused. 2 refused before anything is written: an unknown command or option, a
 * malformed name, a wrong remove or reserved, a pool edit the pools refuse, or a start this machine, its base branch
 * or the lane's list cannot take (no pool, being removed with nothing to land). 3 abort, ticket-abort or remove
 * listed what would be lost and nothing was answered. 4 ticket-start: another lane claims the ticket (see
 * ticket-takeover). 5 the start gate asks about the limit or the week reserve; nothing was started, and the printed
 * line answers yes.
 */
import { blockingPull } from '../lib/main-checkout.mjs';
import { migrateFlowState } from '../lib/flow-migrate.mjs';
import { laneFilePath, laneOfFile, readLaneFile, writeLaneFile } from '../lib/lane-files.mjs';
import { readTypedOr } from '../lib/typed.mjs';
import { FLOW_CONFIG_FILE, readFlowSession } from '../lib/flow-config.mjs';
import { envOf, flowEnv, stateFileIn } from '../lib/names.mjs';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { isatty } from 'node:tty';
import { fileURLToPath } from 'node:url';

import { assertBase, baseBranch, baseDrift, baseDriftLine, baseRef, resolveBase } from '../lib/base-branch.mjs';
import { TargetError, canonical, comparablePath, gitPaths, registeredInstances, worktreeName } from '../lib/slots.mjs';
import { FLOW_ROOT, flowCommand, flowScript, startRoot } from '../lib/roots.mjs';
import { flowVersion, flowVersionText } from '../lib/flow-version.mjs';
import { emptyStamp, flowCodeBehind, flowCodeLines, readRecords as readCodeRecords, stampAt } from '../lib/flow-code.mjs';
import { runHook } from '../lib/sandbox.mjs';
import { flowRefusal } from '../gate/flow-hook.mjs';
import {
  MARKER_FILE,
  deleteBranchIfExists,
  addressesOfWorktree,
  branchCarries,
  describeAddresses,
  describeBytes,
  fetchOrigin,
  findWorktree,
  folderBytes,
  leftoverLine,
  orphanedWorktrees,
  readMarker,
  removeLeftover,
  slotOfWorktree,
  stackedOnOf,
  sweepVerdict,
  teardownWorktree,
  worktreesOf,
} from '../lib/worktrees.mjs';
import {
  COORDINATION_BRANCH,
  QUEUE_FILE,
  RESERVED_FILE,
  RUNNING_LANES_FILE,
  USAGE_FILE,
  branchesCarrying,
  isDropMark,
  parseReserved,
  strayReservations,
  ticketIdsOnBase,
  claimsOverview,
  claimsLines,
  isClaim,
  parseClaims,
  TICKET_CLAIMS_FILE,
  parseQueue,
  parseRunning,
  runningProblems,
  readCoordination,
  writeCoordination,
} from './coordination.mjs';
import { hookText } from '../lib/sandbox.mjs';
import {
  activeTickets,
  accountLanesOf,
  lineFromOf,
  beatDecision,
  beatLaneIds,
  claimsOfAccount,
  countWords,
  dropWaitMark,
  START_ASKS_EXIT,
  laneTicketLimit,
  limitsFor,
  weekStopWords,
  questionCounts,
  limitSource,
  heldState,
  otherMachines,
  readLimits,
  restPhase,
  startingIn,
  WAITING_PREFIX,
  waitMarkOf,
} from './limits.mjs';
import { readResume } from './lane-rest.mjs';
import {
  POOL_VERBS,
  LIST_VERBS,
  deletePool,
  editLanePools,
  editPool,
  resumeAllPlan,
  resumeOrder,
  LAUNCH_SETTLE_SECONDS,
  launchSettled,
  startAllPlan,
  startAsks,
  startUnits,
  askLines,
  laneSkipWhy,
  isPoolLaneId,
  laneHeading,
  lanePools,
  lanesNamingBlock,
  lanesOfPool,
  listAssignments,
  listLabel,
  listPools,
  noPoolError,
  orderCallError,
  poolNameError,
  poolOfLane,
  poolOrder,
  primeSharedPools,
  readPool,
  setSharedNetwork,
  listedLanes,
  readLaneName,
  writeLaneName,
} from './pools.mjs';
import { readLanes } from '../lib/lane-store.mjs';
import { appendInbox, inboxLine, inboxStatusLines, listInboxes, machineLaneSet, statusReader, sweepInboxes, sweepReport, tellPlan } from '../lib/inboxes.mjs';
import { STARTING_MS, isLaneProcess, lanePidPath, liveLaneRunners, machineLaneCount as laneCountOf, readLanePid } from '../lib/lane-pids.mjs';
import { LOCAL_CONFIG_FILE } from '../lib/local-config.mjs';
import { gateText, loadText, measureLoads } from '../lib/loads.mjs';
import { blockLabel, dropReservation, matchBlock, readPlan, ticketsOnBase } from '../lib/plan.mjs';
import { CLOSED_STATUSES, bandOf } from '../lib/board-vocabulary.mjs';
import { ID_PATTERN as TICKET_ID, STARTABLE_STATUSES, ticketPathOf } from '../lib/read-tickets.mjs';
import { dropParked, readParked, updateParked } from '../lib/parked.mjs';
import { NEEDS_INPUT_STATE } from '../lib/take-refusal.mjs';
import { slotState } from './merge-slot.mjs';
import { RUNTIME_FOLDER, rootOfRuntime, runtimeOf } from '../lib/runtime.mjs';
import { COMPILE_CACHE_OFF, removeShortTemp } from '../lib/temp-dirs.mjs';
import { sectionFinished } from './section-finished.mjs';
import { ABORTING, LANDING_MARKS, abortedPath, addAborted, dropAborted, eachTarget, laneTargets, liftLaneFinish, markKind, markPath, resumeLiftsFinish, resumeStartsRunner } from './lane-verbs.mjs';
import {
  RUNNER_ROWS,
  checkRunIn,
  closePane,
  landingRunOf,
  startRunning,
  endTakes,
  paneAlive,
  paneOf,
} from './session.mjs';
import { forgetClaim, listClaims, ticketLaneId } from './ticket-start.mjs';
import { PHASE_WORDS, dropStart, heldElsewhere as startHeldElsewhere, liveStart, readStart, startOfTicket, startPath, startWords } from './lane-start.mjs';
import { PAUSE_GIT_WAIT_MS, endTree, frozenHolders, gitWorkDir, holdsLockIn, lockHolders, repoTopOf, waitForLock } from './process-tree.mjs';
import { platformRefusal } from '../lib/platform.mjs';
import { isRemovableLane, markRemoving, readRemoving, removalOf, removeLaneFiles, removingStart } from './lane-remove.mjs';
import {
  SUBSCRIPTIONS,
  UNIT,
  UNIT_NOTE,
  WEEK_POINTS,
  claimCheck,
  describeStop,
  describeUsage,
  duration,
  fiveHours,
  readingReport,
  freshReading,
  latestReading,
  percent,
  accountOfKind,
  accountSummaries,
  adoptWeekTotal,
  noteAccount,
  probe,
  readAccount,
  readRecords,
  record,
  sessionRuns,
  setWeekTotal,
  spentLocally,
  stamp,
  sessionLevelOf,
  ticketFields,
  tokensText,
  catalogNotes,
  runningReading,
  usageStore,
  weekLineOf,
  weekStop,
  weekTotal,
  weightCatalog,
} from './usage.mjs';
import { checkoutRootOf, describeReport, landedReport, reportRefOf } from './usage-report.mjs';
import { parseUsage, sharedWeekTotal, spentFrom, usageDecision, usageEntries } from './usage-record.mjs';

const MAIN = startRoot();
const STATE = runtimeOf(MAIN);
const TICKET_START = 'lanes/ticket-start.mjs';
const LANE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAMPLE_LANE = 'lane-1';
const QUIET_MINUTES = 15;
const USAGE = [
  `usage: ${flowCommand('lanes/worker.mjs')} <command> [<block>] [options]`,
  '  <block> = a block name or its unique prefix, like Settings (one quoted argument when it has several words)',
  '  <lane id> = the id of a lane: lane-<n> (a lane of the pools), ticket-<id> (one ticket)',
  '  Only what stands in a pool is worked. A lane works the list of pools it holds (assign), in list order; a lane that was never',
  '  configured has no pool. The plan is the overview and the order inside a block, no source of work.',
  '  start [<lane id>] [--model <model>]    without a name: start all -- every lane defined on this machine, in lane-id order: the lanes with a',
  '                                         list (assign), then the lanes without a list that hold a claim or a parked ticket;',
  '                                         each as its own start would start it, up to the effective machine or account limit',
  `                                         (\`limits\` of ${LOCAL_CONFIG_FILE}, counted in tickets that work or gate); a defined lane past the`,
  '                                         limit stays off and is named. No lane that is not defined is opened, nothing stays in force, and a',
  '                                         lane that ends starts no other. With a lane id (lane-<n>): starts that lane (refused',
  '                                         with no pool in its list)',
  '  name <lane id> \'<text>\'                a display name for the lane, shown after its id (lane-1 · Datenschutz) by status and the',
  '                                         board; empty text removes it; the tmux window keeps its id',
  '  pool                                   list every pool with its entries in order and its lanes (running or not)',
  '  pool order <name> <Block>…             print the tickets a refill of the pool <name> from the blocks named gives -- their tickets still',
  '                                         to build (not uat, done, dropped or deferred), block by block in plan order, nothing sorted by',
  '                                         depends -- and the line that writes them; writes nothing (/flow:plan runs it)',
  '  pool <name> [replace] <names…>         state the pool <name> (free text on one line, one quoted argument) on the coordination branch:',
  '                                         <names> are ticket IDs and block names (a multi-word name quoted), in the order written,',
  '                                         replacing the list; the pool is created when it does not exist; a block is taken ticket by',
  '                                         ticket in plan order, a ticket whose depends are not met stays in the list',
  '  pool <name> append <names…>            add the names at the end',
  '  pool <name> prepend <names…>           add the names at the front, in the order given',
  '  pool <name> insert-at <n> <names…>     put the names from entry n on (1-based; the length plus one appends); insert-at is the CLI form',
  '                                         of insertAt',
  '  pool <name> remove <names…>            take every occurrence of each named entry out of the list, the rest stays in order; a name that is',
  '                                         not in the list is refused and nothing is written; an emptied pool stays as an empty list',
  '  pool <name> --clear                    remove the pool, also while a lane lists it or runs: it leaves every lane\'s list from the next claim',
  '                                         on and a ticket in work stays. A refusal exits 2 and writes nothing; an edit while a lane',
  '                                         runs is allowed: the lane reads the pool at every claim',
  '  assign <lane id> [<pool> …]            replace the lane\'s list, this machine\'s own (no pool: an empty list, the lane does not',
  '                                         start); each pool must exist',
  '  assign <lane id> append|prepend|remove <pool> …  edit the list: append at the end, prepend at the front in the order given, remove',
  '                                         the named ones. A ticket in work is not changed',
  '  usage [--json] [--claims-stdin] [--no-probe] [--week-total <W>] [--report-of <checkout>]',
  '                                         the usage block that status ends with, every figure in W (weighted tokens): the account\'s week',
  '                                         total (stated or default), consumed, the open claims with estimate, spent and remaining, the',
  '                                         remainder up to the week stop the claim check takes, then the control report (estimate against actual of the landed tickets, the',
  '                                         architect\'s accuracy); --json: the block as JSON (the board reads it);',
  '                                         --claims-stdin: the open claims as JSON on stdin, no git or gh, no report; --no-probe: no new reading;',
  '                                         --week-total <W>: state this account\'s week total (a whole number or 404M);',
  '                                         --report-of <checkout>: only the control report of that checkout, another project\'s too,',
  '                                         nothing of the account',
  '  pause [<lane id> | <block>]                      PAUSE: freeze the running commands of every ticket in work of the lane -- the running session,',
  '                                         the landing session and the sessions of its parked tickets (no commit; a running git commit, or a',
  '                                         git command while the index lock stands, gets up to 30 s to end; one frozen past that is named) -- and take',
  '                                         their instances down; every command such a session starts is refused until the resume. Refused',
  '                                         for a session whose ticket holds the merge slot. ticket-pause acts on that one ticket',
  '  resume [<lane id> | <block>]                     after a pause: the instance comes up, the frozen commands carry on, the session is told',
  '                                         (refused while the pause still waits for the session\'s git commit);',
  '                                         after a stop (or a pause whose pane is gone): the ticket\'s own session is reopened with',
  '                                         claude --resume in its worktree, the instance up; every frozen session of the lane carries on and its',
  '                                         parked tickets queue again at the end. A lane that is not paused or stopped but finishes: its',
  '                                         finish is taken back, it goes on with its pools at its next claim. Without a lane (resume all):',
  '                                         the lanes in lane-id order, up to the effective limit; before each lane that makes tickets count',
  '                                         again the counts are read afresh, and a lane past the limit stays paused or stopped, named with it',
  '  stop [<lane id> | <block>]                       STOP: every ticket in work of the lane -- the running session, the landing session and the',
  '                                         sessions of its parked tickets -- commits once and ends; the lane closes it and takes the',
  '                                         instance down; each ticket stays wip with worktree, branch and claim. Refused while paused or',
  '                                         in the merge slot. ticket-stop acts on that one ticket',
  '  finish [<lane id> | <block>]                     FINISH: land every ticket in work of the lane -- the running one, the landing one and every',
  '                                         parked one, which keep their lines in the merge queue -- start nothing new and end after the',
  '                                         last landing; without a lane it does that for every lane of this machine (a paused one is skipped).',
  '                                         ticket-finish acts on that one ticket; resume takes a finish back',
  '  stopped                                run by a session that was asked to stop: it has committed',
  '  beat [--log]                           write this machine\'s running lanes to RUNNING-LANES.json and its week point and tracked W per ticket to USAGE.json on the coordination branch',
  '                                         (every lane does it at its start and every 20 minutes)',
  '  abort [<lane id> | <block>] [--yes --listed=<key>]  names what it would lose and asks; on abort the session ends now,',
  '                                         and worktree, instance, branch and claim go, the ticket is back at its open status (todo or reopened);',
  '                                         --yes skips the question, never the list, and needs the key of the list',
  '                                         that was answered: one that changed is refused',
  '  remove lane-<n> [--resume | --abort --yes --listed=<key>]  REMOVE a lane of the pools. Nothing runs, nothing in work, parked or claimed:',
  `                                         its files under ${RUNTIME_FOLDER} go at once (the pools it listed stay) and the number is free. A`,
  '                                         lane that works, holds parked tickets or finishes: set to finish and marked "being removed";',
  '                                         it goes after its last landing. A paused or stopped lane: the command lists its tickets and the',
  '                                         two answers and changes nothing -- --resume (resume the tickets, then remove) or --abort (abort',
  '                                         the tickets as `abort <lane id>` does, then remove at once; needs the key of the list)',
  '  status [<block>] [--json]              every block with each lane and machine that works it, and its ticket; then each lane with its',
  '                                         feed (block, list or ticket) and each of its tickets with its state (working, gate, parked,',
  "                                         paused, stopped); --json prints the lanes' reading as data; without a block also the folders next to",
  '                                         the main checkout that git no longer knows as worktrees',
  '  reserved [drop <ID>]                   list the lines of RESERVED with their state; `drop` takes the line of a number that never became a',
  '                                         ticket out (one coordination commit; the highest line stays as a "(dropped)" mark so',
  '                                         the number stays spent); refused for a ticket on a branch of origin or on the base branch',
  `  tell <all|lane-<n>> [--ticket <ID>] <text>  leave a standing instruction: one line in ${RUNTIME_FOLDER}/all.md or <lane>.md, which each new`,
  '                                         session reads; with --ticket the line goes when that ticket lands; prints the file afterwards',
  '  sweep [--inboxes]                      first remove the inboxes nobody reads and the lines of landed tickets; --inboxes',
  '                                         only that. Then remove those folders whose ticket',
  '                                         is at uat, done or dropped, whose branch is gone from origin, and which no claim and no running',
  '                                         session holds',
  '  lane <block>                           print the ids of the lanes that work the block now (lane-<n>)',
  "  ticket-start <ID> [--model <model>]    start a worker for one ticket the operator picks out",
  '  ticket-pause <ID> | ticket-resume <ID>  pause that one worker, or carry it on (the same session)',
  '  ticket-stop <ID>                       STOP that one worker: commit once, the lane closes the session; ticket-resume reopens it',
  '  ticket-finish <ID>                     finish after its ticket: it lands it, then ends; a paused worker is refused, and so is a ticket that',
  '                                         does not run and has no parked record',
  '  ticket-abort <ID> [--yes --listed=<key>]  abort one ticket: its own worker, or -- a ticket of a section worker on this machine --',
  "                                         that ticket alone (its session, worktree, branch, claim, queue line); the worker's other",
  '                                         tickets and its runner go on; a landing ticket is refused',
  "  ticket-tell [--inbox] <ID> <text>      type the text into the ticket's running session -- refused while a",
  "                                         dialog is open or it is paused; with none running, or with --inbox, into its worker's inbox",
  "  ticket-takeover <ID> [--adopt|--discard]  show another worker's claim of the ticket, then adopt or discard it",
].join('\n');

let sink = null;
let perLane = false;
class LaneFailure extends Error {}
const quit = (code, message = 'the start failed -- what it printed is above') => {
  if (perLane) throw new LaneFailure(message);
  process.exit(code);
};
const fail = (message, code = 1) => {
  if (perLane) throw new LaneFailure(message);
  if (sink) appendFileSync(sink, `${new Date().toISOString()} ${message}\n`);
  else process.stderr.write(`[worker] ${message}\n`);
  process.exit(code);
};
const say = (line = '') =>
  sink ? appendFileSync(sink, `${new Date().toISOString()} ${line}\n`) : process.stdout.write(`${line}\n`);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const quote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

function run(command, args, { env = process.env, cwd = MAIN, quiet = false, maxBuffer } = {}) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer });
  if (!quiet && result.error) fail(`${command} ${args.join(' ')}: ${result.error.message}`);
  return result;
}

const git = (args, opts) => run('git', args, opts);

function ticketStart(args, lane) {
  return run(process.execPath, [flowScript(TICKET_START), ...args], { env: { ...process.env, ...flowEnv({ LANE: lane }) } });
}

function mainCheckout() {
  const common = resolve(MAIN, git(['rev-parse', '--git-common-dir'], { cwd: MAIN }).stdout.trim());
  const own = resolve(MAIN, git(['rev-parse', '--git-dir'], { cwd: MAIN }).stdout.trim());
  return common === own;
}

function requireMainCheckout() {
  if (!mainCheckout()) fail(`run this in the main checkout, not in a worktree (${MAIN}).`);
}

function fetch() {
  const result = git(['fetch', '-q', 'origin', baseBranch(MAIN), 'coordination'], { quiet: true });
  if (result.status !== 0) fail(`git fetch failed:\n${result.stderr}`);
}

function planOnCoordination() {
  const { plan } = readPlan(MAIN);
  return {
    blocks: plan.blocks.map(({ name, about, tickets }) => ({ name, about, rows: tickets.map((ticket) => ({ id: ticket })) })),
  };
}

function resolveBlockName(blocks, wanted, code = 1) {
  const match = matchBlock(blocks, wanted);
  if (match.name) return match.name;
  const labelOf = (name) => blockLabel(blocks.find((block) => block.name === name));
  if (match.ambiguous) fail(`"${wanted}" starts more than one block:\n${match.ambiguous.map((name) => `  ${labelOf(name)}`).join('\n')}`, code);
  const blocksText = `The blocks:\n${blocks.map((block) => `  ${blockLabel(block)}`).join('\n')}`;
  fail(`no block of the plan is named or starts with "${wanted}". ${blocksText}`, code);
}

const workerNameOf = (id) => id.charAt(0).toUpperCase() + id.slice(1);

function coordinationText(file) {
  const ref = `origin/${COORDINATION_BRANCH}`;
  const known = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { quiet: true }).status === 0;
  return known ? (git(['show', `${ref}:${file}`], { quiet: true }).stdout ?? '') : '';
}

function blocksState(sampleLane, blocks) {
  const result = ticketStart(['--block'], sampleLane);
  const out = result.stdout ?? '';
  const lane = out.match(/^lane: (\S+)$/m)?.[1];
  if (!lane || !lane.includes('/')) fail(`could not tell this machine's lane:\n${out}${result.stderr}`);
  const states = new Map();
  const ready = new Map();
  for (const row of out.split('\n')) {
    const block = blocks.find((one) => row.startsWith(`  ${blockLabel(one)}: `));
    if (block) {
      const text = row.slice(blockLabel(block).length + 4);
      states.set(block.name, text.replace(/; (first ready: \S+|nothing ready)$/, ''));
      ready.set(block.name, /; first ready: (\S+)$/.exec(text)?.[1] ?? null);
    }
  }
  return { host: lane.slice(0, lane.lastIndexOf('/')), states, ready };
}

function refuseBrokenFlow() {
  const refusal = flowRefusal(MAIN);
  if (refusal) fail(refusal);
}

function context({ main = false, flowGuard = false } = {}) {
  if (main) requireMainCheckout();
  if (flowGuard) refuseBrokenFlow();
  fetch();
  const plan = planOnCoordination();
  const { host, states, ready } = blocksState(SAMPLE_LANE, plan.blocks);
  const heldHere = new RegExp(`open claim by lane ${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/(lane-[1-9]\\d*)\\b`, 'g');
  const blocks = plan.blocks.map(({ name, about }) => {
    const state = states.get(name) ?? '';
    const held = [...new Set([...state.matchAll(heldHere)].map((match) => match[1]))];
    return { block: name, about, state, ready: ready.get(name) ?? null, held };
  });
  return { plan, host, blocks, lane: (id) => `${host}/${id}` };
}


export function machineHost(laneId, root = MAIN) {
  if (envOf('TICKET_HOST')) return envOf('TICKET_HOST');
  const read = git(['--no-optional-locks', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, quiet: true });
  const common = (read.stdout ?? '').trim();
  try {
    return (common && laneId && readLanes(common)[laneId]?.host) || hostname();
  } catch {
    return hostname();
  }
}

const pidPath = (id, runtime = STATE) => lanePidPath(id, runtime);

const readPidFile = (id, runtime = STATE) => readLanePid(id, runtime);

function liveRunner(id, runtime = STATE) {
  const entry = readPidFile(id, runtime);
  return entry && isLaneProcess(entry.pid, id) ? entry : null;
}

const liveRunners = (runtime = STATE) => liveLaneRunners(runtime);

function runningLane(id) {
  const entry = readPidFile(id);
  if (!entry) return null;
  if (isLaneProcess(entry.pid, id)) return entry;
  rmSync(pidPath(id), { force: true });
  return null;
}

export function dropDeadPidFiles(runtime = STATE) {
  if (!existsSync(runtime)) return [];
  const dropped = [];
  for (const name of readdirSync(runtime).filter((file) => file.endsWith('.pid'))) {
    const entry = readPidFile(name.slice(0, -4), runtime);
    if (!entry || isLaneProcess(entry.pid, entry.id)) continue;
    rmSync(pidPath(entry.id, runtime), { force: true });
    dropped.push(entry);
  }
  return dropped;
}

function runningLanes() {
  if (!existsSync(STATE)) return [];
  return readdirSync(STATE)
    .filter((name) => name.endsWith('.pid'))
    .map((name) => runningLane(name.slice(0, -4)))
    .filter(Boolean);
}

function machineLanes() {
  return machineLaneSet(listedLanes(STATE), runningLanes().map((entry) => entry.id));
}

function sweepInboxFiles() {
  try {
    const result = sweepInboxes(STATE, { files: true, lanes: machineLanes(), statusOf: statusReader(ticketsOnBase(MAIN)) });
    for (const line of sweepReport(result)) say(line);
    return true;
  } catch (error) {
    process.stderr.write(`warning: the inboxes were not swept -- ${String(error?.message ?? error).split('\n')[0]}\n`);
    return false;
  }
}

function openClaims({ strict = false, refused = 'nothing is aborted' } = {}) {
  const result = run(process.execPath, [flowScript(TICKET_START), '--claims', '--fetch-once'], { quiet: true });
  if (strict && result.status !== 0) {
    fail(`the claims could not be read, so ${refused}:\n${result.stdout ?? ''}${result.stderr ?? ''}`);
  }
  const claims = (result.stdout ?? '')
    .split('\n')
    .map((row) => row.split('\t'))
    .filter((cells) => cells.length >= 7)
    .map(([id, title, branch, author, date, lane, section]) => ({ id, title, branch, author, date, lane, section }));
  if (result.status !== 0) claims.unread = true;
  return claims;
}

function blockOf(ctx, wanted, code = 1) {
  const name = resolveBlockName(ctx.plan.blocks, wanted, code);
  return ctx.blocks.find((one) => one.block === name);
}

function blockLaneIds(ctx, block, { runtime = STATE, running = runningLanes(), claims = () => openClaims() } = {}) {
  const ids = new Map();
  let read = null;
  const claimed = () => (read ??= claims());
  for (const lane of lanesNamingBlock(runtime, block.block)) {
    if (running.some((entry) => entry.id === lane) || laneHoldsWork(lane, { runtime, claims: claimed, host: ctx.host })) ids.set(lane, workerNameOf(lane));
  }
  return ids;
}

export function lanesFor(ctx, wanted, { runtime = STATE, running = runningLanes(), claims } = {}) {
  const held = (blocks) => blocks.flatMap((block) => block.held.map((id) => [id, workerNameOf(id)]));
  if (!wanted) {
    const ids = new Map(running.map((entry) => [entry.id, entry.what || entry.id]));
    for (const [id, name] of held(ctx.blocks)) if (!ids.has(id)) ids.set(id, name);
    return [...ids].map(([id, name]) => ({ id, name }));
  }
  if (isPoolLaneId(wanted)) return [{ id: wanted.toLowerCase(), name: wanted }];
  const block = blockOf(ctx, wanted);
  const ids = blockLaneIds(ctx, block, { runtime, running, claims });
  if (!ids.size) say(`no lane works the block ${block.block}`);
  return [...ids].map(([id, name]) => ({ id, name }));
}

function openWindow({ id, name, args, label }) {
  const command = [
    'cd',
    quote(MAIN),
    `&& node ${quote(flowScript('lanes/lane.mjs'))}`,
    `--lane ${id}`,
    `--worker ${quote(name)}`,
    ...args,
    '|| exec bash',
  ];
  const window = laneWindow(id);
  const session = sessionOf(id);
  const pane = paneOf(session);
  const above = paneAlive(pane, session?.pid) ? pane : null;
  const result = above
    ? run('tmux', ['split-window', '-v', '-b', '-d', '-l', String(RUNNER_ROWS), '-t', above, command.join(' ')], {
        quiet: true,
      })
    : run('tmux', ['new-window', '-d', '-n', window, command.join(' ')], {
        quiet: true,
      });
  if (above && result.status === 0) run('tmux', ['rename-window', '-t', above, window], { quiet: true });
  const where = above ? `, above its session still running in the pane ${above}` : '';
  say(`${window}: ${result.status === 0 ? `${label}${where}` : `not started: ${result.stderr}`}`);
  return result.status === 0;
}

const laneWindow = (id) => worktreeName(MAIN, String(id).replace(/^ticket-/, ''));

function modelOf(argv) {
  const at = argv.indexOf('--model');
  return at === -1 ? 'opus' : argv[at + 1];
}

const finishAsked = (id, runtime = STATE) => existsSync(join(runtime, `finish-${id}`));

function liftFinish(id) {
  rmSync(join(STATE, `finish-${id}`), { force: true });
  dropStopMarks(id);
}

function dropStopMarks(id) {
  const session = sessionOf(id);
  if (session?.ticket && paneAlive(paneOf(session), session.pid)) return;
  for (const kind of ['stop', 'stopped']) rmSync(laneFilePath(STATE, id, kind), { force: true });
}

const endedPath = (id) => laneFilePath(STATE, id, 'lane-ended');
const START_LOCK_STALE_MS = 10 * 60e3;
const PID_WAIT_SECONDS = 30;

// A JSON mark of a lane's session, or of its landing session (role 'landing'): `<lane>.<mark>.json` or
// `<lane>.landing-<mark>.json`; the pause marks stay text.
const readMarkOf = (id, role, mark, runtime = STATE) => readLaneFile(runtime, id, markKind(role, mark));

const minutesAgo = (ms) => `${Math.max(0, Math.round(ms / 60e3))} min`;

function limitState(host) {
  const limits = readLimits(MAIN, { host });
  if (limits.problem) return { problem: limits.problem };
  const account = readAccount();
  const accountId = account?.id ?? null;
  let others = [];
  let note = null;
  if (!accountId) note = 'account unknown, only this machine counts';
  else {
    try {
      const entries = parseRunning(readCoordination(MAIN, { strict: false }).files[RUNNING_LANES_FILE]);
      if (runningProblems(entries).length) {
        note = `${RUNNING_LANES_FILE} on the coordination branch cannot be used -- fix it by hand; no beat is written until then`;
      }
      others = otherMachines(entries, { host, accountId }).filter((other) => other.host !== machineHost(null));
    } catch (error) {
      note = `the running lanes of other machines could not be read (${firstLine(error.message)}), only this machine counts`;
    }
  }
  return { ...limitsFor({ limits, account, host, others }), host, accountId, others, note, source: limits.source, files: limits.files };
}

const startingPath = (id) => laneFilePath(STATE, id, 'starting');
export { startingIn };

const startingLanes = (live) => startingIn(STATE, live);

export const machineLaneCount = (runtime = STATE) => laneCountOf(runtime);

export function laneCounts({ runtime = STATE, others = [], now = Date.now(), alive } = {}) {
  const active = activeTickets({ runtime, runners: liveRunners(runtime), now, ...(alive ? { alive } : {}) });
  return {
    machine: active.machine,
    lanes: active.lanes,
    account: active.lanes + others.reduce((sum, other) => sum + other.lanes, 0),
    waiting: active.waiting,
  };
}

export const beatLanes = (runtime = STATE) => beatLaneIds(runtime, liveRunners(runtime));

const countsOf = (state) => laneCounts({ others: state.others });

export function questionLaneCounts({ lane = null, adds = { machine: 1, account: 1 }, others = [], runtime = STATE, now = Date.now(), alive } = {}) {
  const active = activeTickets({ runtime, runners: liveRunners(runtime), now, ...(alive ? { alive } : {}) });
  return questionCounts({ active, others: others.reduce((sum, other) => sum + other.lanes, 0), lane, adds });
}

function weekStopNow() {
  const account = readAccount();
  if (!account?.id || !SUBSCRIPTIONS[account.kind]) return null;
  try {
    const reading = runningReading(readRecords(usageStore(STATE, account)));
    return reading ? weekStop(reading, weekLineOf(MAIN, account).line) : null;
  } catch {
    return null;
  }
}

const weekWords = (stop) => `the week is at the reserve line (${percent(stop.used)} of ${percent(stop.line)})`;

// A lane keeps its limits: a start or resume past one, or a start at the week reserve, is refused. Only
// ticket-resume of a Start alone lane (beyond) takes the limit on a yes, --beyond-limit.
function startGate(argv, { command, lane = null, adds = { machine: 1, account: 1 }, askReserve = false, state, verb = 'started', beyond = false }) {
  const stop = askReserve ? weekStopNow() : null;
  const readable = !state.problem;
  const asks = startAsks({
    counts: readable ? questionLaneCounts({ lane, adds, others: state.others }) : null,
    limits: readable ? { machine: state.machine.lanes, account: state.account.lanes, type: state.type } : null,
    stopText: stop ? describeStop({ stop }) : null,
    askReserve,
  });
  if (!asks.length) return;
  if (!beyond) {
    for (const ask of asks) say(`refused: ${ask.kind} -- ${ask.text}`);
    fail(`Nothing was ${verb}: a lane keeps its limits; Start alone passes them for its one ticket.`);
  }
  if (!argv.includes('--beyond-limit')) {
    for (const line of askLines(asks)) say(line);
    say(`a yes: ${flowCommand('lanes/worker.mjs')} ${command} --beyond-limit`);
    say(`Nothing was ${verb}.`);
    process.exit(START_ASKS_EXIT);
  }
  say(`over the limit -- ${verb} anyway on a yes: ${asks[0].text}`);
}

const roomOrder = (mark, id) => [Date.parse(mark?.room ?? '') || Number.MAX_SAFE_INTEGER, id];
const later = ([a, x], [b, y]) => a > b || (a === b && x > y);

export function roomIn({ id, state, runtime = STATE, now = Date.now(), alive } = {}) {
  const runners = liveRunners(runtime);
  const self = runners.find((entry) => entry.id === id);
  const mine = roomOrder(self ? waitMarkOf(runtime, self) : null, id);
  const behind = runners.filter((entry) => {
    const mark = entry.id === id ? null : waitMarkOf(runtime, entry);
    return mark?.room && later(roomOrder(mark, entry.id), mine);
  }).length;
  const counts = laneCounts({ runtime, others: state.others, now, alive });
  const yielding = state.others.filter((other) => state.host && other.host > state.host).reduce((sum, other) => sum + (other.rooms ?? 0), 0);
  const machine = counts.machine - behind;
  const account = counts.account - behind - yielding;
  const at = `${machine} of ${state.machine.lanes} on this machine, ${account} of ${state.account.lanes} on the account`;
  const fits = machine <= state.machine.lanes && account <= state.account.lanes;
  return { fits, why: `with it counted, ${at}` };
}

export function tryStartLock(runtime = STATE) {
  const lock = join(runtime, 'start.lock');
  for (let tries = 0; tries < 2; tries++) {
    try {
      mkdirSync(lock);
      writeFileSync(join(lock, 'owner'), `${process.pid}\n`);
      return lock;
    } catch {
      try {
        const stale = staleLock(lock);
        if (!stale || lockOwner(lock) !== stale.owner) return null;
        rmSync(lock, { recursive: true, force: true });
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function admitFromWait(id, { runtime = STATE, state = null, alive } = {}) {
  const limits = state ?? limitState(machineHost(id));
  if (limits.problem) {
    dropWaitMark(runtime, id);
    return { fits: true, why: `the lane limits cannot be read (${limits.problem}), so nothing holds the lane back` };
  }
  const lock = tryStartLock(runtime);
  if (!lock) return { fits: false, why: `a start is opening lanes (${RUNTIME_FOLDER}/start.lock)` };
  try {
    const room = roomIn({ id, state: limits, runtime, alive });
    if (room.fits) dropWaitMark(runtime, id);
    return room;
  } finally {
    dropStartLock(lock);
  }
}

const sourceWords = ({ source }) => (source === 'local' ? LOCAL_CONFIG_FILE : "the flow's defaults");

function limitLines(state, counts) {
  const read = state.typeRead ? 'read from the usage reading' : `not read: ${state.why} -- the lowest line`;
  const accountFrom =
    state.account.from === 'other'
      ? ` (${state.account.heldBy.host} sets ${state.account.heldBy.lanes}, this machine ${state.account.own} -- the smaller holds)`
      : state.account.from === 'lowest' && state.typeRead
        ? ' (no entry for it -- the lowest entry)'
        : '';
  const machineFrom = state.machine.from === 'line' ? 'its line' : 'the default';
  const others = state.others.map((other) => `${other.host} ${other.lanes}, beat ${minutesAgo(other.ageMs)} ago`);
  return [
    `lanes: ${state.type ?? 'unknown'} account (${read}) ${state.account.lanes}${accountFrom}; machine ${state.host} ${state.machine.lanes} (${machineFrom}); limits from ${sourceWords(state)}; effective ${state.effective}`,
    `running: ${countWords(counts, state.machine.lanes)} active tickets on this machine (working, gate, landing), ${counts.account} lanes on the account${others.length ? ` (${others.join('; ')})` : ''}` +
      `${counts.waiting ? `; ${counts.waiting} more wait${counts.waiting === 1 ? 's' : ''} only for parked tickets, not counted` : ''}${state.note ? ` -- ${state.note}` : ''}`,
  ];
}

function loadWarning(host) {
  const limits = readLimits(MAIN, { host });
  return limits.problem ? null : limitsFor({ limits, account: null, host }).warning;
}

function limitsReport(host) {
  const state = limitState(host);
  if (state.problem) return { problem: state.problem };
  const counts = countsOf(state);
  return {
    lines: limitLines(state, counts),
    source: state.source,
    files: state.files,
    type: state.type,
    typeRead: state.typeRead,
    why: state.why,
    account: state.account,
    machine: { name: host, ...state.machine },
    effective: state.effective,
    warning: state.warning,
    running: { machine: counts.machine, lanes: counts.lanes, account: counts.account, waiting: counts.waiting, others: state.others, note: state.note },
  };
}

function waitForRunner(id) {
  for (let seconds = 0; seconds < PID_WAIT_SECONDS; seconds++) {
    if (liveRunner(id)) {
      rmSync(startingPath(id), { force: true });
      return true;
    }
    sleep(1000);
  }
  say(`${id}: no live runner after ${PID_WAIT_SECONDS} s -- counted as running for ${STARTING_MS / 60e3} minutes`);
  return false;
}

const FIRST_STEP_SECONDS = 180;

function firstSteps(opened) {
  const until = Date.now() + FIRST_STEP_SECONDS * 1000;
  const seen = new Set();
  const found = new Map();
  for (;;) {
    for (const { id, since } of opened) {
      if (found.has(id)) continue;
      const fresh = (mark) => (mark && Date.parse(mark.at) >= since ? mark : null);
      const ended = fresh(readLaneFile(STATE, id, 'lane-ended'));
      const way = fresh(readLaneFile(STATE, id, 'under-way'));
      if (way) found.set(id, { way, since: ended });
      else if (ended) found.set(id, { ended });
      else if (liveRunner(id)) seen.add(id);
      else if (seen.has(id)) {
        sleep(1000);
        found.set(id, { ended: fresh(readLaneFile(STATE, id, 'lane-ended')) ?? { reason: 'gone', code: null } });
      }
    }
    if (found.size === opened.length || Date.now() >= until) break;
    sleep(1000);
  }
  const never = { reason: 'no-runner', code: null };
  return opened.map(({ id }) => [id, found.get(id) ?? (liveRunner(id) ? { slow: true } : { ended: seen.has(id) ? { reason: 'gone', code: null } : never })]);
}

// A lane whose runner ended with an error code (no-mark, failed, an abort by a signal), with its reason and the first line of its message,
// which names the ticket a session gone without its end mark left; null while it runs or after a clean end.
export function endedLine({ runs, marks }) {
  const ended = marks?.ended;
  if (runs || !ended?.code) return null;
  const message = ended.message ? ` -- ${String(ended.message).split('\n')[0]}` : '';
  return `ended${ended.at ? ` ${localTime(ended.at)}` : ''}: ${ended.reason}, exit ${ended.code}${message}`;
}

export function endedAtOnce(id, ended, tag = id) {
  const code = ended.code === undefined || ended.code === null ? 'no exit code' : `exit ${ended.code}`;
  const why =
    ended.reason === 'gone'
      ? 'its runner is gone and left no end mark'
      : ended.reason === 'no-runner'
        ? `no runner came up within the wait; should it still come up, the start counted it as running for ${STARTING_MS / 60e3} minutes`
        : ended.reason;
  const lines = [`${tag}: not started -- its lane ended at once (${code}, ${why})`];
  if (ended.message) lines.push(...ended.message.split('\n').map((line) => `    ${line}`));
  else lines.push(`    its window ${laneWindow(id)} shows what it printed`);
  return lines;
}

function confirmStart(id, tag, since) {
  waitForRunner(id);
  const [[, step]] = firstSteps([{ id, since }]);
  if (step.ended) {
    for (const line of endedAtOnce(id, step.ended, tag)) say(line);
    quit(1, `${tag}: its runner ended at once (above)`);
  }
  say(`started: ${tag}${firstStepNote(step)}`);
}

export function launchMarks(state, id, since, runner) {
  const fresh = (mark) => (mark && Date.parse(mark.at) >= since ? mark : null);
  const ownWait = (mark) => Boolean(runner) && mark?.pid === runner.pid;
  return {
    ended: fresh(readLaneFile(state, id, 'lane-ended')),
    start: fresh(readStart(startPath(state, id))),
    way: fresh(readLaneFile(state, id, 'under-way')),
    waits: ownWait(readLaneFile(state, id, 'wait')) || ownWait(runner ? waitMarkOf(state, { id, pid: runner.pid }) : null),
    runner: Boolean(runner),
  };
}

function settleLaunch(id, since) {
  const until = Date.now() + LAUNCH_SETTLE_SECONDS * 1000;
  while (Date.now() < until && !launchSettled(launchMarks(STATE, id, since, liveRunner(id)))) sleep(1000);
}

const firstStepNote = (step) =>
  step.way
    ? `: ${step.way.step}${step.since ? ` -- and has ended since (${step.since.reason}, exit ${step.since.code ?? '?'})` : ''}`
    : ` -- no first step after ${FIRST_STEP_SECONDS} s; its runner still runs, its window shows where it stands`;

function parkedFreeLanes() {
  if (!existsSync(STATE)) return [];
  return readdirSync(STATE)
    .map((file) => laneOfFile(file, 'parked'))
    .filter((id) => id && isPoolLaneId(id) && readParked(MAIN, id).length > 0);
}

function poolOffers(id, offered = []) {
  const run = ticketStart(['--next', '--pool', id, ...offered.flatMap((one) => ['--skip', one])], id);
  const first = (run.stdout ?? '').trim().split('\n')[0] ?? '';
  const ticket = first.split('\t')[0] ?? '';
  const found = run.status === 0 && TICKET_ID.test(ticket);
  if (found) offered.push(ticket);
  return found;
}

export function launchUnit({ id, tag, skip, prepare = () => {}, launch, settle, now = Date.now }) {
  let openedAt = null;
  return {
    id,
    tag,
    skip,
    open: () => {
      prepare();
      const at = now();
      if (!launch(at)) return false;
      openedAt = at;
      return true;
    },
    settle: () => (openedAt === null ? undefined : settle(openedAt)),
  };
}

function startAll(ctx, state, { model }) {
  const counts = countsOf(state);
  const claimed = openClaims();
  const offeredIds = [];
  const holds = (lane) => claimed.some((claim) => claim.lane === ctx.lane(lane)) || parkedIn(STATE, lane);
  const atReserve = weekStopNow();
  const runningWhy = (id) => {
    const running = runningLane(id);
    if (running) return `runs already (pid ${running.pid})`;
    if (startingLanes([]).includes(id)) return 'its runner is starting';
    return readRemoving(STATE, id) ? 'being removed' : null;
  };
  const clearMarks = (id) => {
    rmSync(join(STATE, `finish-${id}`), { force: true });
    dropStopMarks(id);
    rmSync(endedPath(id), { force: true });
    writeLaneFile(STATE, id, 'starting', { at: Date.now() });
  };
  const opened = [];
  const unitOf = ({ id, name, tag, why, args, label }) =>
    launchUnit({
      id,
      tag,
      skip: () => runningWhy(id) ?? why(),
      prepare: () => clearMarks(id),
      launch: (openedAt) => {
        const window = openWindow({ id, name, args: [...args, `--model ${model}`], label });
        if (!window) {
          rmSync(startingPath(id), { force: true });
          return false;
        }
        waitForRunner(id);
        opened.push({ id, since: openedAt, tag });
        return true;
      },
      settle: (openedAt) => settleLaunch(id, openedAt),
    });
  const laneUnit = (lane, pools, where) =>
    unitOf({
      id: lane,
      name: workerNameOf(lane),
      tag: `${workerNameOf(lane)} (${lane}, ${where})`,
      why: () => laneSkipWhy({ lane, holds, pools, reserveWords: atReserve ? weekWords(atReserve) : null, offers: () => poolOffers(lane, offeredIds) }),
      args: ['--pool'],
      label: `opened, ${where}`,
    });
  const hostPrefix = `${ctx.host}/`;
  const heldFreeLanes = claimed.flatMap((claim) => (claim.lane?.startsWith(hostPrefix) && isPoolLaneId(claim.lane.slice(hostPrefix.length)) ? [claim.lane.slice(hostPrefix.length)] : []));
  const units = startUnits({ listed: listAssignments(STATE), heldFreeLanes, parkedFreeLanes: parkedFreeLanes() }).map((unit) =>
    laneUnit(unit.lane, unit.pools ?? [], unit.kind === 'listed' ? `pools ${unit.pools.join(' → ') || 'none'}` : 'holds work, no list'),
  );
  const plan = startAllPlan({ units, counts, limits: { machine: state.machine.lanes, account: state.account.lanes, type: state.type } });
  return () => reportStartAll(plan, opened);
}

function reportStartAll({ skipped, off }, opened) {
  const started = [];
  const failed = [];
  for (const [id, step] of firstSteps(opened)) {
    const { tag } = opened.find((one) => one.id === id);
    if (step.ended) failed.push(...endedAtOnce(id, step.ended, tag));
    else started.push(`${tag}${firstStepNote(step)}`);
  }
  say(`started: ${started.length ? '' : 'none'}`);
  for (const line of started) say(`  ${line}`);
  if (failed.length) say('ended at once:');
  for (const line of failed) say(`  ${line}`);
  if (failed.length) process.exitCode = 1;
  say(`skipped: ${skipped.length ? '' : 'none'}`);
  for (const line of skipped) say(`  ${line}`);
  if (off.length) say('stays off:');
  for (const line of off) say(`  ${line}`);
  say(`start all: ${started.length + failed.length} started, ${skipped.length} skipped, ${off.length} stay${off.length === 1 ? 's' : ''} off at the limit`);
}

const START_OPTIONS = ['--model'];
const refuseOption = (command, flag) =>
  fail(`"${flag}" is no option of ${command}: pool names, ticket IDs and block names are told by their form, there is no flag for them. Nothing was changed.`, 2);

const parkedIn = (runtime, id) => (readLaneFile(runtime, id, 'parked') ?? []).length > 0;

export function laneHoldsWork(id, { claims = () => openClaims(), runtime = STATE, host = null } = {}) {
  if (parkedIn(runtime, id)) return true;
  if (readLaneFile(runtime, id, 'reopen') || readLaneFile(runtime, id, 'stopped') || readLaneFile(runtime, id, 'stop') || sessionOf(id, runtime)) return true;
  return claims().some((claim) => (host ? claim.lane === `${host}/${id}` : claim.lane?.endsWith(`/${id}`)));
}

export function startRefusal(id, options = {}) {
  return noPoolError(options.runtime ?? STATE, id, () => laneHoldsWork(id, options));
}

function startPoolLane(id, state, argv, { keepFinish: keep = false, onNotOpened = null } = {}) {
  let keepFinish = keep;
  if (state.problem) say(`lane limits: ${state.problem}`);
  else for (const line of limitLines(state, countsOf(state))) say(line);
  const running = runningLane(id);
  if (running) {
    say(`${workerNameOf(id)} (${id}): runs already (pid ${running.pid}) -- left as it is`);
    return;
  }
  const marked = removingStart({ removing: Boolean(readRemoving(STATE, id)), holds: readRemoving(STATE, id) ? laneHolds(id, { claims: openClaims({ strict: true, refused: 'nothing is started' }), queue: queueEntries() }).length > 0 : false, keepFinish });
  if (marked.refuse) fail(`${workerNameOf(id)} (${id}): is being removed and holds nothing to land -- it takes no start; its files go at the next read. Nothing was changed.`, 2);
  keepFinish = marked.keepFinish;
  if (!keepFinish) startGate(argv, { command: `start ${id}`, lane: id, askReserve: !laneHoldsWork(id), state });
  if (keepFinish) dropStopMarks(id);
  else liftFinish(id);
  const since = Date.now();
  const where = `pools ${lanePools(STATE, id).join(' → ')}`;
  const opened = openWindow({ id, name: workerNameOf(id), args: ['--pool', `--model ${modelOf(argv)}`], label: `opened, ${where}` });
  if (!opened) {
    onNotOpened?.();
    quit(1, 'its window could not be opened (above)');
  }
  confirmStart(id, `${workerNameOf(id)} (${id})`, since);
}

const knownTicketOf = (plan) => {
  const onBase = ticketsOnBase(MAIN);
  const planned = new Set(plan.blocks.flatMap((block) => block.rows.map((row) => row.id)));
  return (id) => onBase.has(id) || planned.has(id);
};

const knownBlockOf = (plan) => (word) => {
  const match = matchBlock(plan.blocks, word);
  return match.name ?? (match.ambiguous ? { ambiguous: match.ambiguous } : null);
};

const laneWords = (lanes) =>
  lanes.length ? lanes.map(({ lane, running }) => `${lane} (${running ? `runs, pid ${running.pid}` : 'no runner'})`).join(', ') : 'no lane';

const lanesOfPoolRunning = (name) => lanesOfPool(STATE, name).map((lane) => ({ lane, running: runningLane(lane) }));

const refusedText = ({ error, store }, lead = '') => (store ? `${lead}${error}` : `${lead}${error}. Nothing was changed.`);

function poolCallError(name, rest) {
  const form = poolNameError(name);
  if (form) return form;
  if (!rest.length) return `pool ${name} needs the names of tickets and blocks (with a verb: ${POOL_VERBS.join(', ')}) or --clear`;
  return null;
}

function poolOrderCommand(argv) {
  const flag = argv.find((arg) => arg.startsWith('--'));
  if (flag) refuseOption('pool order', flag);
  const [pool, ...names] = argv;
  const early = orderCallError(pool, names);
  if (early) fail(early, 2);
  setSharedNetwork(false);
  let read;
  try {
    read = readPlan(MAIN);
  } catch (error) {
    const why = String(error?.message ?? error).split('\n')[0];
    try {
      read = readPlan(MAIN, { cached: true });
    } catch (cachedError) {
      fail(`the plan cannot be read: ${why}; nor at the last fetched tip: ${String(cachedError?.message ?? cachedError).split('\n')[0]}`);
    }
    if (!read.tip) fail(`the plan cannot be read: ${why}; and no coordination tip was fetched before`);
    process.stderr.write(`the plan is read from the last fetched coordination tip ${read.tip.slice(0, 9)} -- the branch could not be read: ${why}\n`);
  }
  primeSharedPools(STATE, { tip: read.tip, files: read.files });
  const ordered = poolOrder({
    pool,
    names,
    blocks: read.plan.blocks,
    tickets: ticketsOnBase(MAIN),
    items: readPool(STATE, pool)?.items ?? [],
    command: flowCommand('lanes/worker.mjs'),
  });
  if (ordered.error) fail(ordered.error, 2);
  for (const line of ordered.lines) say(line);
}

function poolCommand(argv) {
  if (argv[0] === 'order') return poolOrderCommand(argv.slice(1));
  mkdirSync(STATE, { recursive: true });
  const flag = argv.find((arg) => arg.startsWith('--') && arg !== '--clear');
  if (flag) refuseOption('pool', flag);
  const name = argv[0];
  if (name === undefined) {
    for (const { name: one, pool } of listPools(STATE)) say(`${one}: ${listLabel(pool)} -- lanes: ${laneWords(lanesOfPoolRunning(one))}`);
    return;
  }
  const rest = argv.slice(1);
  const wrongForm = poolCallError(name, rest);
  if (wrongForm) fail(`${wrongForm}. Nothing was changed.`, 2);
  if (rest.length === 1 && rest[0] === '--clear') {
    requireMainCheckout();
    const deleted = deletePool(STATE, name);
    if (deleted.missing) {
      say(`${name}: had no pool`);
      return;
    }
    if (deleted.error) fail(refusedText(deleted), 2);
    const lanes = deleted.moved;
    say(`${name}: pool removed${lanes.length ? ` -- it left the list${lanes.length === 1 ? '' : 's'} of ${lanes.join(', ')} from the next claim on; a ticket in work stays` : ''}`);
    return;
  }
  requireMainCheckout();
  fetch();
  const plan = planOnCoordination();
  const edited = editPool(STATE, name, rest, {
    knownTicket: knownTicketOf(plan),
    knownBlock: knownBlockOf(plan),
  });
  if (edited.error) fail(refusedText(edited, 'the pool is refused: '), 2);
  const { items } = edited;
  const running = lanesOfPoolRunning(name).filter((one) => one.running);
  say(`${name}: pool stated -- ${listLabel({ items })}${running.length ? ` (${running.map((one) => one.lane).join(', ')} take${running.length === 1 ? 's' : ''} it with the next claim)` : ''}`);
}

const listWords = (pools) => (pools.length ? pools.join(' → ') : 'no pool');

function assignCommand(argv) {
  const flag = argv.find((arg) => arg.startsWith('--'));
  if (flag) refuseOption('assign', flag);
  const [lane, ...words] = argv;
  if (!lane) fail(`assign needs a lane id: worker.mjs assign <lane id> [<pool> …] replaces its list (no pool: an empty list, the lane does not start), assign <lane id> ${LIST_VERBS.slice(1).join('|')} <pool> … edits it. Nothing was changed.`, 2);
  if (!isPoolLaneId(lane)) fail(`"${lane}" is no lane id: a lane is named lane-<n>. Nothing was changed.`, 2);
  const verb = LIST_VERBS.includes(words[0]) ? words.shift() : 'replace';
  const id = lane.toLowerCase();
  const dry = editLanePools(STATE, id, verb, words, { write: false });
  if (dry.error) fail(`${dry.error}. Nothing was changed.`, 2);
  requireMainCheckout();
  const edited = editLanePools(STATE, id, verb, words);
  say(`${id}: list is ${listWords(edited.pools)}${runningLane(id) ? ' (from its next claim; the ticket in work stays)' : ''}`);
}

function nameCommand(argv) {
  const flag = argv.find((arg) => arg.startsWith('--'));
  if (flag) refuseOption('name', flag);
  const [lane, ...words] = argv;
  if (!lane || !isPoolLaneId(lane)) fail(`name needs a lane id: worker.mjs name <lane id> '<text>' (empty text removes the name). "${lane ?? ''}" is none. Nothing was changed.`, 2);
  requireMainCheckout();
  mkdirSync(STATE, { recursive: true });
  const named = writeLaneName(STATE, lane.toLowerCase(), words.join(' '));
  say(named ? `${lane.toLowerCase()}: shown as ${laneHeading(lane.toLowerCase(), named)}` : `${lane.toLowerCase()}: display name removed`);
}

function start(wanted, argv, { keepFinish = false } = {}) {
  const platform = platformRefusal();
  if (platform) fail(platform, 2);
  const tokens = Array.isArray(wanted) ? wanted : wanted ? [wanted] : [];
  const flag = argv.find((arg) => arg.startsWith('--') && !START_OPTIONS.includes(arg));
  if (flag) refuseOption('start', flag);
  const single = tokens.length === 1 ? tokens[0] : null;
  if (tokens.length > 1 || (single !== null && !isPoolLaneId(single))) {
    fail(`start takes a lane id or nothing: "${tokens.join(' ')}" is none -- a pool is made with worker.mjs pool <name> <names…>, and assign puts it into a lane's list. Nothing was changed.`, 2);
  }
  if (single !== null) {
    const noPool = startRefusal(single.toLowerCase());
    if (noPool) fail(noPool, 2);
  }
  try {
    assertBase(MAIN);
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    fail(`${error.message} Nothing was started.`, 2);
  }
  const ctx = context({ main: true, flowGuard: true });
  if (!process.env.TMUX) fail('run this inside tmux: each worker gets a window of the current tmux session.');
  const state = limitState(ctx.host);
  if (!tokens.length && state.problem) fail(`the lane limits cannot be read -- nothing is started: ${state.problem}`);
  mkdirSync(STATE, { recursive: true });
  wanted = tokens[0] ?? null;
  if (!wanted) {
    const lock = takeStartLock({ waiting: `another start is opening lanes -- this start waits for it (${RUNTIME_FOLDER}/start.lock)` });
    if (!lock) fail(`another start has held ${RUNTIME_FOLDER}/start.lock for five minutes -- nothing is started; run the start again`);
    let report = null;
    try {
      for (const line of limitLines(state, countsOf(state))) say(line);
      report = startAll(ctx, state, { model: modelOf(argv) });
    } finally {
      dropStartLock(lock);
    }
    report();
    return;
  }
  return startPoolLane(wanted.toLowerCase(), state, argv, { keepFinish });
}

function dropStartLock(lock) {
  try {
    if (readFileSync(join(lock, 'owner'), 'utf8').trim() === String(process.pid)) rmSync(lock, { recursive: true, force: true });
  } catch {
    return;
  }
}

function lockOwner(lock) {
  try {
    return Number(readFileSync(join(lock, 'owner'), 'utf8').trim()) || null;
  } catch {
    return null;
  }
}

function ownerAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function staleLock(lock) {
  const owner = lockOwner(lock);
  const age = Date.now() - statSync(lock).mtimeMs;
  if (owner ? !ownerAlive(owner) : age > 60e3) return { owner };
  return age > START_LOCK_STALE_MS ? { owner } : null;
}

function takeStartLock({ waiting = null } = {}) {
  const lock = join(STATE, 'start.lock');
  for (let waited = 0; waited <= 300; waited += 2) {
    try {
      mkdirSync(lock);
      writeFileSync(join(lock, 'owner'), `${process.pid}\n`);
      process.on('exit', () => dropStartLock(lock));
      return lock;
    } catch {
      try {
        const stale = staleLock(lock);
        if (stale && lockOwner(lock) === stale.owner) {
          rmSync(lock, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
    }
    if (waited === 0 && waiting) say(waiting);
    sleep(2000);
  }
  return null;
}

function beatUsage() {
  try {
    const account = readAccount();
    if (!account?.id) return;
    noteAccount(STATE, account);
    const store = usageStore(STATE, account);
    const records = readRecords(store);
    const host = machineHost(null);
    const entries = usageEntries(MAIN);
    adoptWeekTotal(store, sharedWeekTotal(entries, account.id));
    const total = weekTotal(store, account, entries);
    const result = writeCoordination(MAIN, usageDecision({ host, accountId: account.id, records, total }), {
      strict: [USAGE_FILE],
      label: 'the usage record',
      again: 'run beat again, it replaces its own line.',
    });
    if (result.changed) say(`beat: ${host} reported its week point to ${USAGE_FILE}`);
  } catch (error) {
    say(`beat: usage record not written -- ${firstLine(error.message)}`);
  }
}

function beat() {
  try {
    const host = machineHost(null);
    const lanes = beatLanes();
    const account = readAccount();
    const limits = readLimits(MAIN, { host });
    const accountLanes = limits.problem ? null : accountLanesOf({ limits, account });
    const result = writeCoordination(MAIN, beatDecision({ host, accountId: account?.id ?? '-', lanes, accountLanes }), {
      strict: [RUNNING_LANES_FILE],
      label: 'the running lanes',
      again: 'run beat again, it replaces its own line.',
    });
    if (result.changed) say(`beat: ${host} runs ${lanes.filter((id) => !id.startsWith(WAITING_PREFIX)).length} lane(s) of ${lanes.length}`);
  } catch (error) {
    say(`beat: not written -- ${firstLine(error.message)}`);
  }
  beatUsage();
}

function eachLane(lanes, work) {
  let failed = 0;
  perLane = true;
  try {
    for (const lane of lanes) {
      try {
        work(lane);
      } catch (error) {
        if (!(error instanceof LaneFailure)) throw error;
        process.stderr.write(`[worker] ${error.message}\n`);
        failed++;
      }
    }
  } finally {
    perLane = false;
  }
  if (failed) process.exitCode = 1;
}

const allLanes = (lanes, wanted) => (wanted ? lanes : resumeOrder([...lanes, ...liveTicketSessions(lanes)]));

function pause(wanted) {
  const ctx = context({ main: true });
  mkdirSync(STATE, { recursive: true });
  const lanes = lanesFor(ctx, wanted);
  eachLane(allLanes(lanes, wanted), (lane) => pauseWide(ctx, lane));
}

function resumeAdds(id) {
  const frozen = ['session', 'landing'].filter((role) => pauseMarked(id, role) && (role === 'session' || sessionLive(sessionOfRole(id, role))));
  const live = frozen.filter((role) => sessionLive(sessionOfRole(id, role)));
  const reopens = (frozen.includes('session') || existsSync(reopenPathOf(id))) && !live.includes('session');
  const parkedOnly = live.length === 0 && !reopens && !runningLane(id) && parkedOf(id).length > 0;
  const machine = live.length + (reopens ? 1 : 0) + (parkedOnly ? 1 : 0);
  return { machine, account: machine && !runningLane(id) ? 1 : 0, word: live.length ? 'paused' : 'stopped', runner: reopens || parkedOnly };
}

export function resumeStep(lane, adds, { touch, markStarting, dropStarting, runnerLive, resume }) {
  touch();
  if (adds.runner) markStarting(lane.id);
  let began = false;
  const outcomes = resume(lane, () => {
    began = true;
  });
  if (!adds.runner) return outcomes;
  const opened = began || outcomes.includes('reopened');
  if (!opened || runnerLive(lane.id)) dropStarting(lane.id);
  return outcomes;
}

function resumeLaneDeps(ctx, lock) {
  return {
    touch: () => utimesSync(lock, new Date(), new Date()),
    markStarting: (id) => writeLaneFile(STATE, id, 'starting', { at: Date.now() }),
    dropStarting: (id) => rmSync(startingPath(id), { force: true }),
    runnerLive: (id) => Boolean(runningLane(id)),
    resume: (lane, onBegin) => {
      let outcomes = [];
      const begin = (one) => {
        startRunner(one.id, one.name, one.name);
        onBegin();
      };
      eachLane([lane], (one) => {
        outcomes = resumeWide(ctx, one, { begin });
      });
      return outcomes;
    },
  };
}

function resumeAll(ctx, state, lock) {
  const lanes = lanesFor(ctx, null);
  lanes.push(...pausedTicketSessions(lanes), ...reopenTicketLanes(lanes));
  lanes.push(...finishMarkedLanes(lanes));
  const limits = { machine: state.machine.lanes, account: state.account.lanes, type: state.type };
  const deps = resumeLaneDeps(ctx, lock);
  const atReserve = weekStopNow();
  const { stayed } = resumeAllPlan({
    lanes,
    limits,
    counts: () => countsOf(state),
    adds: ({ id }) => resumeAdds(id),
    resume: (lane) => (takeBackFinish(lane, { atReserve }) ? [] : resumeStep(lane, resumeAdds(lane.id), deps)),
  });
  for (const { lane, why, word } of stayed) say(`${lane.name} (${lane.id}): stays ${word} -- ${why}`);
}

function laneHeld(id) {
  const pausedNow = (one, role, session) => (sessionLive(session) ? pausedSince(one, Date.parse(session.started) || 0, STATE, role) : pauseMarked(one, role));
  if (targetsOf(id).some((target) => pausedNow(target.id, target.role, target.session))) return true;
  if (['session', 'landing'].some((role) => sessionOfRole(id, role)?.ticket && pausedNow(id, role, sessionOfRole(id, role)))) return true;
  return existsSync(reopenPathOf(id));
}

export function finishStaysNote(lane, { removing = false } = {}) {
  if (removing) return null;
  return `${lane.name} (${lane.id}): is paused or stopped -- the resume carries it on and its finish stays; resume again to take the finish back`;
}

function resumeGate(argv, { command, ctx, lane, beyond = false }) {
  if (resumeLiftsFinish({ finish: finishAsked(lane.id), held: laneHeld(lane.id) })) return;
  const adds = resumeAdds(lane.id);
  if (adds.machine === 0) return;
  startGate(argv, { command, lane: lane.id, adds, state: limitState(ctx.host), verb: 'resumed', beyond });
}

function resume(wanted, argv = [], { removing = false } = {}) {
  const ctx = context({ main: true, flowGuard: !removing });
  mkdirSync(STATE, { recursive: true });
  if (argv.includes('--beyond-limit')) {
    fail('"--beyond-limit" is no option of resume: a lane keeps its limits; ticket-resume <ID> --beyond-limit passes them for Start alone. Nothing was changed.', 2);
  }
  const lanes = wanted ? lanesFor(ctx, wanted) : [];
  if (lanes.length === 1 && !removing) resumeGate(argv, { command: `resume ${wanted}`, ctx, lane: lanes[0] });
  if (wanted) {
    eachLane(lanes, (lane) => {
      if (!takeBackFinish(lane, { removing })) resumeWide(ctx, lane);
    });
    return;
  }
  const state = limitState(ctx.host);
  if (state.problem) fail(`the lane limits cannot be read -- nothing is resumed: ${state.problem}`);
  const lock = takeStartLock({ waiting: `another start is opening lanes -- this resume waits for it (${RUNTIME_FOLDER}/start.lock)` });
  if (!lock) fail(`another start has held ${RUNTIME_FOLDER}/start.lock for five minutes -- nothing is resumed; run the resume again`);
  try {
    resumeAll(ctx, state, lock);
  } finally {
    dropStartLock(lock);
  }
}

function takeBackFinish(lane, { removing = false, atReserve = null } = {}) {
  if (!resumeLiftsFinish({ finish: finishAsked(lane.id), held: laneHeld(lane.id) })) {
    const note = finishAsked(lane.id) ? finishStaysNote(lane, { removing }) : null;
    if (note) say(note);
    return false;
  }
  if (atReserve) {
    say(`${lane.name} (${lane.id}): its finish stays -- ${weekWords(atReserve)}`);
    return true;
  }
  liftLaneFinish(STATE, lane.id);
  say(
    `${lane.name} (${lane.id}): its finish is taken back -- ` +
      (runningLane(lane.id)
        ? 'it goes on with its pools at its next claim; its ticket in work and its parked tickets are left as they are'
        : 'it does not run; a start may start it again'),
  );
  return true;
}

function stop(wanted) {
  const ctx = context({ main: true });
  mkdirSync(STATE, { recursive: true });
  const lanes = lanesFor(ctx, wanted);
  eachLane(allLanes(lanes, wanted), (lane) => stopWide(ctx, lane));
}

function finish(wanted) {
  const ctx = context({ main: true });
  mkdirSync(STATE, { recursive: true });
  const lanes = lanesFor(ctx, wanted);
  for (const { id, name } of allLanes(lanes, wanted)) {
    if (isPaused(id)) {
      process.stderr.write(`[worker] ${name} (${id}): is paused, and finish takes no paused worker: resume carries it on to its pull request, abort throws it away. Nothing was changed.\n`);
      if (wanted) process.exitCode = 1;
      continue;
    }
    writeFileSync(join(STATE, `finish-${id}`), '');
    say(`${name} (${id}): ${runningLane(id) ? 'lands every ticket in work, parked ones too, starts nothing new and ends after the last landing' : 'does not run'}`);
  }
}

function processGroupOf(pid) {
  const pgid = Number((run('ps', ['-o', 'pgid=', '-p', String(pid)], { quiet: true }).stdout ?? '').trim());
  return Number.isInteger(pgid) && pgid > 0 ? pgid : null;
}

function trySignal(target, signal) {
  try {
    process.kill(target, signal);
    return true;
  } catch {
    return false;
  }
}

function signalLane(entry, signal) {
  const pgid = processGroupOf(entry.pid);
  const group = pgid && pgid !== processGroupOf(process.pid);
  if (!group || !trySignal(-pgid, signal)) trySignal(entry.pid, signal);
}

function waitGone(id, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (!runningLane(id)) return true;
    sleep(500);
  }
  return !runningLane(id);
}

const pausePath = (id, runtime = STATE) => join(runtime, `${id}.pause`);
const pausedPath = (id, runtime = STATE) => join(runtime, `${id}.paused`);

const sessionOf = (id, runtime = STATE) => readLaneFile(runtime, id, 'session');

const landingOf = (id, runtime = STATE) => readLaneFile(runtime, id, 'landing');

const markPathOf = (id, role, mark, runtime = STATE) => markPath(runtime, id, role, mark);

const sessionOfRole = (id, role, runtime = STATE) => (role === 'landing' ? landingOf(id, runtime) : sessionOf(id, runtime));

const endKindOf = (role) => (role === 'landing' ? 'landing-end' : 'end');

const laneLabel = (id, name, role) => (role === 'landing' ? `${name} (${id}, landing session)` : `${name} (${id})`);

const sessionLive = (session) => Boolean(session?.ticket && paneAlive(paneOf(session), session.pid));

export function targetsOf(id, readers = {}) {
  const {
    runtime = { session: sessionOf(id), landing: landingOf(id) },
    alive = sessionLive,
    parked = parkedOf(id),
    sessionsOf = (ticket) => sessionsOfTicket(ticket),
  } = readers;
  return laneTargets(id, { runtime, alive, parked, sessionsOf });
}

const TARGET_ERRORS = { expected: (error) => error instanceof LaneFailure };

export function walkTargets(targets, act) {
  return eachTarget(targets, (target, index) => act(target, index === 0), TARGET_ERRORS);
}

export function walkLane(ctx, lane, act, readers = {}) {
  const targets = readers.targets ?? targetsOf(lane.id, readers);
  if (!targets.length) return act(ctx, lane, { role: 'session', first: true });
  return walkTargets(targets, (target, first) =>
    act(ctx, { id: target.id, name: target.id === lane.id ? lane.name : target.session.ticket }, { role: target.role, first }),
  );
}

const WAITS_FOR_AN_ANSWER = /Enter to select|\u276f\s*1\.|Do you want to proceed|\(y\/n\)/;

const SETTLE_MS = 300;

function screenOf(pane) {
  const screen = run('tmux', ['capture-pane', '-p', '-t', pane, '-S', '-40'], { quiet: true });
  return screen.status === 0 ? (screen.stdout ?? '') : null;
}

export function dialogOf(pane) {
  const screen = screenOf(pane);
  const asks = WAITS_FOR_AN_ANSWER.test(screen ?? '');
  return { asks, screen: asks ? screen : null };
}

function keysWouldMiss(pane, where) {
  const mode = run('tmux', ['display-message', '-p', '-t', pane, '#{pane_in_mode}'], { quiet: true });
  const screen = screenOf(pane);
  if (mode.status !== 0 || screen === null) return { why: `the screen of ${where} could not be read` };
  if ((mode.stdout ?? '').trim() !== '0') return { copy: true, why: `${where} is in copy mode, where keys go to tmux` };
  if (WAITS_FOR_AN_ANSWER.test(screen)) return { dialog: true, why: `a dialog is open in ${where}` };
  return null;
}

function untoldHint(told, then) {
  const clear = told.typed ? ' and clear the typed text there (Ctrl-u)' : '';
  if (told.dialog) return ` Answer it in its pane${clear}, then ${then}.`;
  if (told.copy) return ` Leave copy mode there with q${clear}, then ${then}.`;
  return '';
}

/** Types `text` into a session's pane through the guard; it narrows the moment a dialog can take the keys, never closes it. */
export function tellSession(session, text) {
  const pane = paneOf(session);
  if (!paneAlive(pane, session?.pid)) return { sent: false, gone: true, why: 'its pane is gone' };
  const where = paneLabel(pane);
  const before = keysWouldMiss(pane, where);
  if (before) {
    return { ...before, sent: false, why: before.dialog ? `${before.why}, and a keystroke sent now would answer it` : before.why };
  }
  const literal = text.endsWith(';') ? `${text.slice(0, -1)}\\;` : text;
  const typed = run('tmux', ['send-keys', '-t', pane, '-l', '--', literal], { quiet: true });
  if (typed.status !== 0) return { sent: false, why: `tmux send-keys failed for ${pane}` };
  sleep(SETTLE_MS);
  const after = keysWouldMiss(pane, where);
  if (after) {
    const what = after.dialog
      ? `a dialog showed in ${where}`
      : after.copy
        ? `${where} went into copy mode`
        : `the screen of ${where} could not be read`;
    return {
      ...after,
      sent: false,
      typed: true,
      why: `${what} after the text was typed; no Enter was sent, and the text is in its prompt or wherever the keys went`,
    };
  }
  const entered = run('tmux', ['send-keys', '-t', pane, 'Enter'], { quiet: true });
  return entered.status === 0 ? { sent: true } : { sent: false, why: `tmux send-keys Enter failed for ${pane}` };
}

function worktreeOfLane(ctx, id, role = 'session') {
  const session = sessionOfRole(id, role);
  if (session?.dir && existsSync(session.dir)) return { dir: session.dir, ticket: session.ticket };
  if (role === 'landing') return null;
  const claim = openClaims().find((c) => c.lane === ctx.lane(id));
  const dir = claim ? findWorktree(MAIN, { id: claim.id })?.path : null;
  return dir ? { dir, ticket: claim.id } : null;
}

function sandboxStep(verb, dir) {
  const slot = existsSync(dir) ? slotOfWorktree(gitPaths(dir)) : null;
  if (slot === null) return { none: true };
  try {
    return runHook(verb === 'stop' ? 'down' : 'up', { root: MAIN, cwd: dir, quiet: verb === 'stop' });
  } catch (error) {
    if (!(error instanceof TargetError)) throw error;
    return { ok: false, line: error.message };
  }
}

function dropEarlierPause(id, session, role = 'session') {
  const started = Date.parse(session?.started);
  if (!started) return;
  for (const path of [markPathOf(id, role, 'pause'), markPathOf(id, role, 'paused')]) {
    try {
      if (statSync(path).mtimeMs < started) rmSync(path, { force: true });
    } catch {}
  }
}

const startOf = (id, ticket) => (id.startsWith('ticket-') ? `ticket-start ${ticket}` : isPoolLaneId(id) ? `start ${id.toLowerCase()}` : `start ${workerNameOf(id)}`);

function endMarkOf(id, session, runtime = STATE, kind = 'end') {
  const mark = readLaneFile(runtime, id, kind);
  return mark?.ticket === session.ticket && mark.session === session.session ? mark : null;
}

function afterTheEnd(id, pane, pid) {
  if (runningLane(id)) return id.startsWith('ticket-') ? '' : '; its runner goes on to the next ticket -- pause again to hold it';
  return paneAlive(pane, pid) ? `; its runner does not run -- close ${paneLabel(pane)} by hand` : '';
}

const reopenPathOf = (id, runtime = STATE) => laneFilePath(runtime, id, 'reopen');
const frozenPathOf = (id, runtime = STATE) => laneFilePath(runtime, id, 'frozen');
const stopPathOf = (id, runtime = STATE) => laneFilePath(runtime, id, 'stop');
const stoppedPathOf = (id, runtime = STATE) => laneFilePath(runtime, id, 'stopped');
const restOf = (id, runtime = STATE) => laneFilePath(runtime, id, 'rest');

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ash', 'nice']);

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s*(.*)$/;

export function parsePs(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => PS_LINE.exec(line))
    .filter(Boolean)
    .map(([, pid, ppid, pgid, stat, start, args]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      stat,
      start: start.replace(/\s+/g, ' '),
      args,
    }));
}

export function psListing() {
  const listed = run('ps', ['-eo', 'pid,ppid,pgid,stat,lstart,args'], {
    env: { ...process.env, LC_ALL: 'C' },
    quiet: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  const procs = listed.status === 0 ? parsePs(listed.stdout) : [];
  return procs.length ? procs : null;
}

const GITHUB_TALKER = [
  /(?:^|[\s'"(;&|])git\s+(?:-\S+\s+(?:[^-\s'"]\S*\s+)?)*(?:push|fetch|pull|ls-remote)(?=$|[\s'";&|)])/,
  /(?:^|[\s/'"(;&|])gh\s/,
  /merge-slot\.mjs/,
];

export const talksToGitHub = (args) => GITHUB_TALKER.some((pattern) => pattern.test(args));

const shortCmd = (args, width = 90) => {
  const one = String(args).replace(/\s+/g, ' ').trim();
  return one.length > width ? `${one.slice(0, width - 3)}...` : one;
};

const isShellCommand = (proc) => SHELLS.has(String(proc.args).split(/\s+/)[0].split('/').pop());

export function planFreeze(listing, sessionPid, ownPid = process.pid) {
  const byPid = new Map(listing.map((proc) => [proc.pid, proc]));
  const children = new Map();
  for (const proc of listing) children.set(proc.ppid, [...(children.get(proc.ppid) ?? []), proc]);
  const sessionGroup = byPid.get(sessionPid)?.pgid ?? null;
  const ownGroup = byPid.get(ownPid)?.pgid ?? null;
  const skipped = new Set([sessionPid, ownPid]);
  for (let up = byPid.get(ownPid); up && !skipped.has(up.ppid) && up.ppid > 1; up = byPid.get(up.ppid)) skipped.add(up.ppid);
  const frozen = { groups: [], pids: [], left: [] };
  const seen = new Set();
  const tops = (children.get(sessionPid) ?? []).filter((proc) => !skipped.has(proc.pid));
  const groupsDone = new Set();
  const descendants = (root) => {
    const found = [];
    const queue = [root];
    while (queue.length) {
      const proc = queue.shift();
      if (seen.has(proc.pid) || skipped.has(proc.pid)) continue;
      seen.add(proc.pid);
      found.push(proc);
      queue.push(...(children.get(proc.pid) ?? []));
    }
    return found;
  };
  for (const top of tops) {
    if (!isShellCommand(top)) {
      frozen.left.push({ pid: top.pid, cmd: shortCmd(top.args), why: 'not a command of the session' });
      continue;
    }
    for (const proc of descendants(top)) {
      if (proc.stat.startsWith('T')) continue;
      if (proc.pgid === ownGroup && proc.pgid !== sessionGroup) continue;
      if (proc.pgid === sessionGroup) {
        if (talksToGitHub(proc.args)) frozen.left.push({ pid: proc.pid, cmd: shortCmd(proc.args), why: 'talks to GitHub' });
        else frozen.pids.push({ pid: proc.pid, start: proc.start, cmd: shortCmd(proc.args) });
        continue;
      }
      if (groupsDone.has(proc.pgid)) continue;
      groupsDone.add(proc.pgid);
      const members = listing.filter((one) => one.pgid === proc.pgid);
      const talker = members.find((one) => talksToGitHub(one.args));
      if (talker) frozen.left.push({ pid: talker.pid, cmd: shortCmd(talker.args), why: 'talks to GitHub', pgid: proc.pgid });
      else {
        const head = members.find((one) => one.pid === proc.pgid) ?? proc;
        frozen.groups.push({ pgid: proc.pgid, pid: head.pid, start: head.start, cmd: shortCmd(head.args) });
      }
    }
  }
  return frozen;
}

export function freezeSession(sessionPid, { signal = trySignal, listing } = {}) {
  const plan = planFreeze(listing, sessionPid);
  const failed = [];
  const groups = plan.groups.filter((one) => signal(-one.pgid, 'SIGSTOP') || (failed.push(one), false));
  const pids = plan.pids.filter((one) => signal(one.pid, 'SIGSTOP') || (failed.push(one), false));
  return { groups, pids, left: plan.left, failed };
}

export function thawRecorded(frozen, { signal = trySignal, listing = psListing(), kill = false } = {}) {
  const entries = [...(frozen?.groups ?? []), ...(frozen?.pids ?? [])];
  if (entries.length && !listing) return { unread: true, done: [], gone: [] };
  const done = [];
  const gone = [];
  const same = (entry) =>
    listing.some(
      (proc) =>
        proc.pid === (entry.pid ?? entry.pgid) &&
        proc.start === entry.start &&
        proc.stat.startsWith('T') &&
        (entry.pgid === undefined || proc.pgid === entry.pgid),
    );
  for (const entry of entries) {
    const label = { ...entry };
    const target = entry.pgid === undefined ? entry.pid : -entry.pgid;
    if (!same(entry)) gone.push(label);
    else {
      if (kill) signal(target, 'SIGTERM');
      if (signal(target, 'SIGCONT')) done.push(label);
      else gone.push(label);
    }
  }
  return { done, gone };
}

const describeFrozen = (list) => list.map((one) => `${one.pgid ? `group ${one.pgid}` : `pid ${one.pid}`} (${one.cmd})`).join('; ');

const timeOf = (iso) => (Date.parse(iso) ? new Date(iso).toTimeString().slice(0, 5) : String(iso).trim());

function slotBlock(ctx, id, ticket, doing, later) {
  const unread = (why) =>
    `${ticket} is not ${doing}: the queue cannot be read from the cached coordination ref (${why}) -- run merge-slot.mjs status, then ${later} again.`;
  try {
    const state = slotState(MAIN, ctx.lane(id), { tickets: [ticket], cached: true });
    if (state.unread) return unread('it is missing');
    if (state.holds) return `${ticket} holds the merge slot -- not ${doing}; its gate must finish. ${later[0].toUpperCase()}${later.slice(1)} it once it has released the slot.`;
    return null;
  } catch (error) {
    return unread(firstLine(error.message));
  }
}

const readRestPhase = (id) => restPhase(STATE, id);

const readMarkAt = (path) => {
  try {
    return readFileSync(path, 'utf8').split('\n')[0];
  } catch {
    return null;
  }
};

const processLives = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

const cwdOf = (pid) => {
  try {
    return readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    return null;
  }
};

function lockCheck(dir) {
  const lockOf = (where) => {
    try {
      const paths = where && existsSync(where) ? gitPaths(where) : null;
      return paths ? { root: comparablePath(paths.root), locked: () => existsSync(join(paths.gitDir, 'index.lock')) } : null;
    } catch {
      return null;
    }
  };
  const locks = [lockOf(dir), lockOf(MAIN)].filter((one, at, all) => one && all.findIndex((other) => other?.root === one.root) === at);
  return holdsLockIn(locks, (proc) => {
    const work = gitWorkDir(proc.args, cwdOf(proc.pid));
    const top = work === null ? null : repoTopOf(work, (dir) => existsSync(join(dir, '.git')));
    return top === null ? null : comparablePath(top);
  });
}

const describeGit = (holders) =>
  `${holders.length === 1 ? 'git command' : `${holders.length} git commands`} (${holders.map((one) => `pid ${one.pid}: ${shortCmd(one.args, 60)}`).join('; ')})`;

const PAUSE_WAIT_STALE_MS = 5 * 60e3;

export const pauseStillWaits = (frozen, { self = process.pid, lives = processLives, now = Date.now() } = {}) =>
  Boolean(frozen?.waiting && frozen.waiting !== self && now - (Date.parse(frozen.at) || 0) < PAUSE_WAIT_STALE_MS && lives(frozen.waiting));

export function pauseAfterWait(waited, { ownMarks, slotBlocked }) {
  if (!waited.seen.length) return 'freeze';
  if (!ownMarks()) return 'resumed';
  if (waited.unread) return 'unread';
  return slotBlocked() ? 'slot' : 'freeze';
}

export function waitedWords({ seen, holders, waitedMs }) {
  if (!seen.length) return 'nothing waited for';
  const secs = `${Math.max(1, Math.round(waitedMs / 1000))} s`;
  if (!holders.length) return `waited ${secs} for its ${describeGit(seen)} to end`;
  return `its ${describeGit(holders)} did not end within ${PAUSE_GIT_WAIT_MS / 1000} s`;
}

const restWords = (phase) =>
  phase === 'down'
    ? 'its commands are frozen and its instance is down already'
    : phase === 'lifting'
      ? 'it is being brought back: its commands run again and its instance comes up'
      : 'its new commands are refused; it waits for a running commit to end, then its commands freeze and its instance goes down';

function pauseLane(ctx, { id, name }, { role = 'session', first = true } = {}) {
  const label = laneLabel(id, name, role);
  const session = sessionOfRole(id, role);
  const pane = paneOf(session);
  if (!session?.ticket || !paneAlive(pane, session.pid)) {
    say(`${label}: ${runningLane(id) ? 'runs no session now' : 'does not run'} -- nothing to pause`);
    return;
  }
  const ended = endMarkOf(id, session, STATE, endKindOf(role));
  if (ended) {
    say(`${label}: ${session.ticket} has ended (${ended.outcome}) -- nothing to pause${afterTheEnd(id, pane, session.pid)}`);
    return;
  }
  const watch = () => (runningLane(id) ? '' : `; its runner does not run -- ${startOf(id, session.ticket)} watches it again`);
  dropEarlierPause(id, session, role);
  if (role === 'session' && existsSync(restOf(id))) {
    say(`${label}: ${session.ticket} rests for the landing of a parked ticket of the lane -- ${restWords(readRestPhase(id))}; the lane brings it back when the landing ends. Nothing was changed.`);
    return;
  }
  if (existsSync(markPathOf(id, role, 'paused'))) {
    say(`${label}: is paused already; resume it to carry on${watch()}`);
    return;
  }
  if (existsSync(markPathOf(id, role, 'stop'))) {
    say(`${label}: is being stopped -- ${session.ticket} commits and the lane closes it; resume reopens it afterwards. Nothing was changed.`);
    return;
  }
  const blocked = slotBlock(ctx, id, session.ticket, 'paused', 'pause');
  if (blocked) {
    say(`${label}: ${blocked} Nothing was changed.`);
    return;
  }
  const listing = psListing();
  if (!listing) {
    process.stderr.write(`[worker] ${label}: not paused -- the process list could not be read (ps). Nothing was changed.\n`);
    process.exitCode = 1;
    return;
  }
  const parked = parkedOf(id).length;
  if (parked && first) {
    say(`${label}: the ${plural(parked, 'line')} of its parked tickets leave the merge queue while it is paused (the lane drops them; they queue again after the resume, at the end)`);
  }
  const at = new Date().toISOString();
  writeLaneFile(STATE, id, markKind(role, 'frozen'), { at, ticket: session.ticket, session: session.session, waiting: process.pid });
  writeFileSync(markPathOf(id, role, 'pause'), `${at}\n${session.ticket}\n`);
  writeFileSync(markPathOf(id, role, 'paused'), `${at}\n${session.ticket}\n`);
  const ownMarks = () => ['pause', 'paused'].every((mark) => readMarkAt(markPathOf(id, role, mark)) === at);
  const dropWaiting = () => {
    const record = readMarkOf(id, role, 'frozen');
    if (record?.waiting === process.pid && record.at === at) rmSync(markPathOf(id, role, 'frozen'), { force: true });
  };
  const takeBack = () => {
    for (const mark of ['pause', 'paused']) if (readMarkAt(markPathOf(id, role, mark)) === at) rmSync(markPathOf(id, role, mark), { force: true });
    dropWaiting();
  };
  const home = worktreeOfLane(ctx, id, role);
  const holds = lockCheck(home?.dir);
  const waited = waitForLock(session.pid, {
    listing: psListing,
    first: listing,
    holds,
    sleep,
    onWait: (holders) => say(`${label}: waits up to ${PAUSE_GIT_WAIT_MS / 1000} s for its ${describeGit(holders)} to end -- it holds the index lock; new commands are refused meanwhile`),
  });
  let late = null;
  const next = pauseAfterWait(waited, { ownMarks, slotBlocked: () => (late = slotBlock(ctx, id, session.ticket, 'paused', 'pause')) });
  if (next === 'resumed') {
    dropWaiting();
    say(`${label}: its pause marks were taken while it waited for its git command (an abort, or a new session of the lane) -- it froze nothing`);
    return;
  }
  if (next === 'unread') {
    takeBack();
    process.stderr.write(`[worker] ${label}: not paused -- the process list could not be read (ps) while it waited for its git command; the pause marks are taken back. Nothing was frozen.\n`);
    process.exitCode = 1;
    return;
  }
  if (next === 'slot') {
    takeBack();
    say(`${label}: ${late} The pause marks are taken back; nothing was frozen.`);
    return;
  }
  const takes = endTakes(session.ticket);
  const queued = queueEntries().some((entry) => entry.lane === ctx.lane(id) && entry.ticket === session.ticket);
  let line = '';
  let procs = waited.procs;
  if (takes || queued) {
    if (takes) sleep(1500);
    const released = run(process.execPath, [flowScript('lanes/merge-slot.mjs'), 'release', '--ticket', session.ticket], {
      env: { ...process.env, ...flowEnv({ LANE: id }) },
      quiet: true,
    });
    line = /released|leaves the queue/.test(released.stdout ?? '') ? ' and its line in the merge queue is released' : ' (its line in the merge queue was not found)';
    procs = psListing() ?? procs;
  }
  const froze = freezeSession(session.pid, { listing: procs });
  const heldFrozen = frozenHolders(lockHolders(procs, session.pid, { holds }), froze);
  writeLaneFile(STATE, id, markKind(role, 'frozen'), {
    at,
    ticket: session.ticket,
    session: session.session,
    takeEnded: takes > 0 || queued,
    groups: froze.groups,
    pids: froze.pids,
    left: froze.left,
    ...(heldFrozen.length ? { lockHeld: heldFrozen.map((one) => ({ pid: one.pid, cmd: shortCmd(one.args) })) } : {}),
  });
  let instance = 'no worktree of its own';
  if (home) {
    const down = sandboxStep('stop', home.dir);
    instance = down.none
      ? `no sandbox is registered for ${home.dir}`
      : down.ok
        ? `the instance of ${home.dir} is down`
        : `taking the instance down failed in ${home.dir}${down.line ? ` (${down.line})` : ''}`;
  }
  const count = froze.groups.length + froze.pids.length;
  say(`${label}: paused ${session.ticket} at ${timeOf(at)} -- no commit, ${waitedWords(waited)}`);
  say(`  froze ${count ? plural(count, 'command') : 'nothing: no command was running'}${count ? `: ${describeFrozen([...froze.groups, ...froze.pids])}` : ''}`);
  for (const one of heldFrozen) say(`  froze a git command that holds the index lock until the resume: pid ${one.pid} (${shortCmd(one.args)})`);
  if (takes || queued) say(`  ${takes ? 'ended its background merge-slot take' : 'its line stood in the merge queue'}${line}: a frozen session must not win the slot; it queues again after the resume`);
  for (const one of froze.left) say(`  left running, ${one.why}: pid ${one.pid} (${one.cmd})`);
  for (const one of froze.failed) say(`  could not be stopped: ${describeFrozen([one])}`);
  say(`  ${instance}; the session lives, worktree, branch and claim stay, the ticket is wip${watch()}`);
}

function liveTicketSessions(listed) {
  const ids = new Set(listed.map((lane) => lane.id));
  return readdirSync(STATE)
    .map((file) => laneOfFile(file, 'session'))
    .filter((id) => id?.startsWith('ticket-') && !ids.has(id))
    .map((id) => ({ id, session: sessionOf(id) }))
    .filter(({ session }) => session?.ticket && paneAlive(paneOf(session), session.pid))
    .map(({ id, session }) => ({ id, name: session.ticket, session }));
}

function pausedTicketSessions(listed) {
  return liveTicketSessions(listed).filter(({ id, session }) => {
    const started = Date.parse(session.started) || 0;
    return [pausePath(id), pausedPath(id)].some((path) => markedSince(path, started));
  });
}

function finishMarkedLanes(listed) {
  const ids = new Set(listed.map((lane) => lane.id));
  return readdirSync(STATE)
    .filter((file) => file.startsWith('finish-'))
    .map((file) => file.slice('finish-'.length))
    .filter((id) => !ids.has(id) && (isPoolLaneId(id) || id.startsWith('ticket-')))
    .map((id) => ({ id, name: workerNameOf(id) }));
}

function reopenTicketLanes(listed) {
  const ids = new Set([...listed.map((lane) => lane.id), ...liveTicketSessions(listed).map((lane) => lane.id)]);
  return readdirSync(STATE)
    .map((file) => laneOfFile(file, 'reopen'))
    .filter((id) => id?.startsWith('ticket-') && !ids.has(id))
    .map((id) => ({ id, name: readLaneFile(STATE, id, 'reopen')?.ticket ?? id.replace(/^ticket-/, '') }));
}

export function pauseWide(ctx, lane, { targets = targetsOf(lane.id), act = pauseLane } = {}) {
  return walkLane(ctx, lane, act, { targets });
}

export function stopWide(
  ctx,
  lane,
  { targets = targetsOf(lane.id), act = stopLane, running = runningLane, markExists = (id) => existsSync(stopPathOf(id)), writeMark = writeStopMark } = {},
) {
  const { id } = lane;
  try {
    walkLane(ctx, lane, act, { targets });
  } finally {
    const own = targets.some((target) => target.id === id && target.role === 'session');
    if (targets.length && !own && running(id) && !markExists(id)) {
      writeMark(id);
      say(`${lane.name} (${id}): runs no session of its own -- its runner ends with the reason stop as soon as it sees the mark, and takes no ticket`);
    }
  }
  return null;
}

function writeStopMark(id) {
  writeLaneFile(STATE, id, 'stop', { at: new Date().toISOString(), ticket: null, session: null });
}

function pauseMarked(id, role) {
  return [markPathOf(id, role, 'pause'), markPathOf(id, role, 'paused')].some((path) => existsSync(path));
}

export function resumeWide(ctx, lane, deps = {}) {
  const { id } = lane;
  const {
    targets = targetsOf(id),
    marked = pauseMarked,
    reopens = (one) => existsSync(reopenPathOf(one)),
    endReason = (one) => readLaneFile(STATE, one, 'lane-ended')?.reason,
    parked = (one) => parkedOf(one).length,
    running = (one) => Boolean(runningLane(one)),
    resume = resumeLane,
    begin = (one) => startRunner(one.id, one.name, one.name),
  } = deps;
  const own = targets.find((target) => target.id === id && target.role === 'session');
  const others = targets.filter((target) => target !== own && marked(target.id, target.role));
  const landingGone = !targets.some((target) => target.id === id && target.role === 'landing') && marked(id, 'landing');
  const acts = [];
  if (marked(id, 'session') || reopens(id) || (!others.length && !landingGone)) acts.push({ id, role: 'session', name: lane.name });
  for (const target of others) acts.push({ id: target.id, role: target.role, name: target.id === id ? lane.name : target.session.ticket });
  if (landingGone) acts.push({ id, role: 'landing', name: lane.name });
  const outcomes = eachTarget(acts, (one) => resume(ctx, { id: one.id, name: one.name }, { role: one.role }), TARGET_ERRORS);
  if (resumeStartsRunner({ running: running(id), resumed: outcomes.filter((outcome) => outcome === 'resumed' || outcome === 'reopened').length, endReason: endReason(id), parked: parked(id) })) {
    say(`${lane.name} (${id}): the lane stopped with parked tickets -- its runner starts and queues them again`);
    begin(lane);
  }
  return outcomes;
}

export const startArgumentOf = (id, name) => (isPoolLaneId(id) ? id.toLowerCase() : name);

function startRunner(id, name, ticket, model) {
  const argv = model ? ['--model', model] : [];
  if (id.startsWith('ticket-')) return ticketStartCommand(ticket, argv, { keepFinish: true });
  return start(startArgumentOf(id, name), argv, { keepFinish: true });
}

function resumeLane(ctx, { id, name }, { role = 'session' } = {}) {
  const label = laneLabel(id, name, role);
  const session = sessionOfRole(id, role);
  dropEarlierPause(id, session, role);
  const pauseMark = markPathOf(id, role, 'pause');
  const markOfPaused = markPathOf(id, role, 'paused');
  const frozenMark = markPathOf(id, role, 'frozen');
  const marked = existsSync(pauseMark) || existsSync(markOfPaused);
  let reopen = role === 'session' ? readLaneFile(STATE, id, 'reopen') : null;
  const live = sessionLive(session);
  if (!marked && !reopen) {
    say(`${label}: is not paused or stopped`);
    return null;
  }
  if (role === 'landing' && !live) {
    const thawed = thawRecorded(readMarkOf(id, role, 'frozen'), { kill: true });
    if (thawed.unread) fail(`${label}: the process list could not be read (ps) -- the pause marks and the record of the frozen commands stay; resume again.`);
    for (const path of [pauseMark, markOfPaused, frozenMark]) rmSync(path, { force: true });
    say(`${label}: its pane is gone -- ${plural(thawed.done.length, 'frozen command')} of it ended, the pause marks are cleared; the lane queues the parked ticket again`);
    return 'cleared';
  }
  if (!marked && live) {
    say(`${label}: a session of ${session.ticket} lives in ${paneLabel(paneOf(session))} and is not paused -- nothing to resume`);
    return null;
  }
  const start = startOf(id, session?.ticket ?? reopen?.ticket ?? name);
  const markPath = [markOfPaused, pauseMark].find((path) => existsSync(path));
  const pausedAt = markPath ? timeOf(readFileSync(markPath, 'utf8').split('\n')[0]) : '';
  const frozen = readMarkOf(id, role, 'frozen');
  const unread = `${label}: the process list could not be read (ps) -- the pause marks and the record of the frozen commands stay; resume again.`;
  if (marked && !live) {
    const thawed = thawRecorded(frozen, { kill: true });
    if (thawed.unread) fail(unread);
    for (const path of [pauseMark, markOfPaused, frozenMark]) rmSync(path, { force: true });
    if (!reopen) {
      if (!session?.ticket || !session.session || !session.dir) {
        fail(`${label}: its session is gone and left no record to reopen -- the pause marks are cleared; ${start} takes the ticket up again in a new session.`);
      }
      reopen = {
        ticket: session.ticket,
        title: session.title,
        session: session.session,
        dir: session.dir,
        name: session.name,
        model: session.model,
        transcript: session.transcript,
        note: `paused at ${pausedAt}`,
      };
      writeLaneFile(STATE, id, 'reopen', reopen);
    }
    if (thawed.done.length) say(`${label}: its session is gone -- ${plural(thawed.done.length, 'frozen command')} of it ended`);
    say(`${label}: its pane is gone -- the session of ${reopen.ticket} is reopened, as after a stop`);
  }
  if (!live) {
    reopenLane(ctx, { id, name }, reopen);
    return 'reopened';
  }
  if (pauseStillWaits(frozen)) {
    say(`${label}: its pause (pid ${frozen.waiting}) still waits for a git command of ${session.ticket} to end, up to ${PAUSE_GIT_WAIT_MS / 1000} s -- the session is not resumed; resume again once it has paused`);
    process.exitCode = 1;
    return null;
  }
  const listing = psListing();
  if (!listing && (frozen?.groups?.length || frozen?.pids?.length)) fail(unread);
  const home = worktreeOfLane(ctx, id, role);
  let instance = 'no worktree of its own';
  if (home) {
    const up = sandboxStep('start', home.dir);
    if (!up.none && !up.ok) {
      fail(`${label}: bringing the instance up failed in ${home.dir}${up.line ? ` (${up.line})` : ''} -- the session stays paused.`);
    }
    instance = up.none ? `no sandbox is registered for ${home.dir}` : `the instance of ${home.dir} is up`;
  }
  const thawed = thawRecorded(frozen, { listing });
  for (const path of [pauseMark, markOfPaused, frozenMark]) rmSync(path, { force: true });
  const told = tellSession(
    session,
    `RESUME: paused at ${pausedAt}. The instance is up again and your frozen commands carry on; carry on exactly where you stopped.` +
      (frozen?.takeEnded
        ? ` The pause ended your background merge-slot take and released your line: start \`merge-slot.mjs take --ticket ${session.ticket}\` again in the background if you were waiting for the slot.`
        : ''),
  );
  const watch = runningLane(id) ? '' : `its runner does not run -- ${start} watches it again`;
  const carried = thawed.done.length ? `, ${plural(thawed.done.length, 'frozen command')} carried on` : '';
  const gone = thawed.gone.length ? `, ${plural(thawed.gone.length, 'recorded command')} no longer stopped (${describeFrozen(thawed.gone)})` : '';
  if (!told.sent) {
    const hint = told.gone
      ? ` The pause marks are cleared; ${start} takes the ticket up again in a new session.`
      : `${untoldHint(told, 'tell it by hand to carry on') || ' Tell it by hand in its pane.'}${watch ? ` And ${watch}.` : ''}`;
    fail(`${label}: ${instance}${carried}, but it was not told -- ${told.why}.${hint}`);
  }
  say(`${label}: resumed in the same session -- ${instance}${carried}${gone}${watch ? `; ${watch}` : ''}`);
  return 'resumed';
}

function reopenLane(ctx, { id, name }, reopen) {
  const runner = runningLane(id);
  if (runner) {
    fail(`${name} (${id}): its runner still runs (pid ${runner.pid}) -- wait until it has ended, then resume again.`);
  }
  if (!process.env.TMUX) fail(`${name} (${id}): run this inside tmux: the reopened session gets a window of the current tmux session.`);
  if (!reopen?.dir || !existsSync(reopen.dir)) {
    fail(`${name} (${id}): the worktree ${reopen?.dir ?? '(none recorded)'} is gone -- ${startOf(id, reopen?.ticket ?? name)} takes the ticket up in a new session.`);
  }
  say(`${name} (${id}): reopening session ${reopen.session} of ${reopen.ticket} (${reopen.note}); its runner brings the instance up`);
  startRunner(id, name, reopen.ticket, reopen.model);
}

function endRestByHand(id, label) {
  const frozen = readLaneFile(STATE, id, 'rest')?.frozen ?? null;
  const thawed = frozen ? thawRecorded(frozen) : { done: [] };
  if (thawed.unread) {
    process.stderr.write(`[worker] ${label}: not stopped -- the process list could not be read (ps), so its frozen commands cannot be thawed. The rest mark stays. Run the stop again.\n`);
    process.exitCode = 1;
    return false;
  }
  rmSync(restOf(id), { force: true });
  say(`${label}: its rest for the landing of a parked ticket ends for the stop -- ${plural(thawed.done.length, 'frozen command')} carried on; its instance stays down`);
  return true;
}

function stopLane(ctx, { id, name }, { role = 'session' } = {}) {
  const label = laneLabel(id, name, role);
  const session = sessionOfRole(id, role);
  const pane = paneOf(session);
  if (!session?.ticket || !paneAlive(pane, session.pid)) {
    if (!runningLane(id)) {
      say(`${label}: does not run -- nothing to stop`);
      return;
    }
    writeLaneFile(STATE, id, markKind(role, 'stop'), { at: new Date().toISOString(), ticket: null, session: null });
    say(`${label}: runs no session now -- its runner ends with the reason stop as soon as it sees the mark, and takes no ticket`);
    return;
  }
  const ended = endMarkOf(id, session, STATE, endKindOf(role));
  if (ended) {
    say(`${label}: ${session.ticket} has ended (${ended.outcome}) -- nothing to stop${afterTheEnd(id, pane, session.pid)}`);
    return;
  }
  dropEarlierPause(id, session, role);
  if (role === 'session' && existsSync(restOf(id)) && !endRestByHand(id, label)) return;
  if (existsSync(markPathOf(id, role, 'pause')) || existsSync(markPathOf(id, role, 'paused'))) {
    process.stderr.write(`[worker] ${label}: is paused -- resume it first, then stop it. Nothing was changed.\n`);
    process.exitCode = 1;
    return;
  }
  const blocked = slotBlock(ctx, id, session.ticket, 'stopped', 'stop');
  if (blocked) {
    say(`${label}: ${blocked} Nothing was changed.`);
    return;
  }
  const again = existsSync(markPathOf(id, role, 'stop'));
  writeLaneFile(STATE, id, markKind(role, 'stop'), { at: new Date().toISOString(), ticket: session.ticket, session: session.session });
  rmSync(markPathOf(id, role, 'stopped'), { force: true });
  const told = tellSession(
    session,
    `STOP requested by the operator: stop your work now and start nothing new -- no agent, no gate, no merge slot (end a background take and release your line with merge-slot.mjs release --ticket ${session.ticket}). ` +
      'Add one work-log line saying where you stand, commit what you have once (a wip commit is fine; its subject names ' +
      `${session.ticket}), then run node ${flowScript('lanes/worker.mjs')} stopped and end your turn. ` +
      'The lane closes this session; the ticket stays wip with its worktree and claim, and a resume reopens this very session.',
  );
  if (!told.sent) {
    if (!again) rmSync(markPathOf(id, role, 'stop'), { force: true });
    process.stderr.write(`[worker] ${label}: not stopped -- ${told.why}.${untoldHint(told, 'stop again')}\n`);
    process.exitCode = 1;
    return;
  }
  const watch = runningLane(id) ? '' : `; its runner does not run -- ${startOf(id, session.ticket)} watches it and closes the session`;
  say(
    `${label}: ${again ? 'asked again, as a stop was asked before, ' : 'asked '}${session.ticket} to stop -- it commits once and reports; the lane then closes the session and takes the instance down. ` +
      `The ticket stays wip with worktree, branch and claim; resume reopens the session${watch}`,
  );
}

function stopped() {
  const id = envOf('LANE') ?? '';
  if (!LANE_ID.test(id)) fail("only a lane's session reports a stop (FLOW_LANE is not set).");
  const own = envOf('TICKET') ?? '';
  const landingAsked = readMarkOf(id, 'landing', 'stop');
  const role = own && landingAsked?.ticket === own && landingOf(id)?.ticket === own ? 'landing' : 'session';
  const asked = role === 'landing' ? landingAsked : readMarkOf(id, 'session', 'stop');
  if (!asked) fail(`${id}: no stop was asked for.`);
  const session = sessionOfRole(id, role);
  if (!session?.ticket || session.ticket !== asked.ticket) fail(`${id}: the stop names ${asked.ticket}, not the ticket of this lane's session.`);
  const head = git(['-C', session.dir ?? process.cwd(), 'rev-parse', 'HEAD'], { quiet: true }).stdout?.trim() ?? '';
  writeLaneFile(STATE, id, markKind(role, 'stopped'), { at: new Date().toISOString(), ticket: session.ticket, session: session.session, head });
  say(`${id}: stopped at ${head.slice(0, 9) || 'an unknown commit'} -- end your turn; the lane closes this session.`);
}

function closeSessionPane(id, runtime = STATE) {
  const path = laneFilePath(runtime, id, 'session');
  if (!existsSync(path)) return '';
  const session = readLaneFile(runtime, id, 'session') ?? {};
  const pane = paneOf(session);
  const closed = closePane(pane, session.pid);
  if (session.ticket) endTakes(session.ticket);
  rmSync(path, { force: true });
  return closed ? `; its session pane ${pane} is closed` : '';
}

function closeLandingPane(id) {
  const path = laneFilePath(STATE, id, 'landing');
  const parked = parkedOf(id);
  const landing = landingOf(id);
  for (const record of parked) endTakes(record.ticket);
  if (!landing) return '';
  const pane = paneOf(landing);
  const closed = closePane(pane, landing.pid);
  endTakes(landing.ticket);
  rmSync(path, { force: true });
  rmSync(laneFilePath(STATE, id, 'landing-end'), { force: true });
  return closed ? `; its landing pane ${pane} is closed` : '';
}

function endLane({ id }) {
  writeFileSync(join(STATE, `finish-${id}`), '');
  const entry = runningLane(id);
  let state = 'did not run';
  if (entry) {
    signalLane(entry, 'SIGINT');
    if (!waitGone(id, 60)) {
      signalLane(entry, 'SIGTERM');
      waitGone(id, 15);
    }
    state = runningLane(id) ? `still runs (pid ${entry.pid}) -- close its runner's pane by hand` : 'ended';
  }
  const closed = closeSessionPane(id) + closeLandingPane(id);
  const slot = run(process.execPath, [flowScript('lanes/merge-slot.mjs'), 'release', '--all'], {
    env: { ...process.env, ...flowEnv({ LANE: id }) },
    quiet: true,
  });
  const released = /released/.test(slot.stdout ?? '') ? '; its merge lines are released' : '';
  return { state, running: Boolean(runningLane(id)), note: `${released}${closed}` };
}

const NOT_ASKED = 3;
const LISTED = 10;
const GH_TIMEOUT_MS = 30_000;
const READ_BUFFER = 64 * 1024 * 1024;
const firstLine = (text) => String(text ?? '').trim().split('\n')[0];
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function revision(ref, cwd = MAIN) {
  const parsed = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd, quiet: true });
  return parsed.status === 0 ? parsed.stdout.trim() : null;
}

function commitLines(args) {
  const log = git(['log', '--format=%H %s', ...args], { quiet: true, maxBuffer: READ_BUFFER });
  return log.status === 0 ? log.stdout.split('\n').filter(Boolean) : null;
}

function openPulls(branch) {
  const list = spawnSync('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number', '--jq', '.[].number'], {
    cwd: MAIN,
    encoding: 'utf8',
    timeout: GH_TIMEOUT_MS,
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
  });
  if (list.error || list.status !== 0) return { unknown: firstLine(list.stderr) || list.error?.message || 'gh failed' };
  return { numbers: list.stdout.split('\n').filter(Boolean) };
}

function boardOnBase(ctx, id) {
  const show = git(['show', `${baseRef(MAIN)}:${ticketPathOf(id)}`], { quiet: true });
  const status = show.status === 0 ? (show.stdout.match(/^status: (\S+)/m)?.[1] ?? '?') : 'not on the base branch';
  const home = ctx.plan.blocks.find((block) => block.rows.some((row) => row.id === id)) ?? null;
  return { status, home };
}

export function markerOf(found, main = MAIN) {
  const marker = readMarker(found.path);
  if (marker || existsSync(found.path)) return marker;
  const admin = join(gitPaths(main).commonDir, 'worktrees');
  for (const name of existsSync(admin) ? readdirSync(admin) : []) {
    try {
      const gitdir = readFileSync(join(admin, name, 'gitdir'), 'utf8').trim();
      if (comparablePath(dirname(gitdir)) !== comparablePath(found.path)) continue;
      return readTypedOr(stateFileIn(join(admin, name), MARKER_FILE), 'flow-worktree');
    } catch {}
  }
  return null;
}

function notThisWorkers(laneId, ticket, found, marker) {
  if (!marker) return `${found.path} carries no mark of the worker that started it`;
  const from = marker.startedFrom ? comparablePath(canonical(marker.startedFrom)) : null;
  if (marker.lane === laneId && marker.ticket === ticket && from === comparablePath(canonical(MAIN))) return null;
  return (
    `${found.path} was started by ${marker.lane ?? 'no lane'} for ${marker.ticket ?? 'no ticket'} from ` +
    `${marker.startedFrom ?? 'an unknown checkout'}, not by ${laneId} for ${ticket} from ${MAIN}`
  );
}

const provenBy = (proven, found) =>
  Boolean(proven?.dir) && (!found || (comparablePath(found.path) === comparablePath(proven.dir) && (!proven.branch || found.branch === proven.branch)));

function ticketLoss(ctx, laneId, ticket, claim, { pulls = true, proven = null } = {}) {
  const found = findWorktree(MAIN, { id: ticket });
  const marker = found ? markerOf(found) : null;
  const vouched = provenBy(proven, found);
  const dir = found?.path ?? (vouched ? proven.dir : null);
  const loss = {
    ticket,
    claim,
    board: boardOnBase(ctx, ticket),
    refusal: vouched
      ? null
      : found
        ? notThisWorkers(laneId, ticket, found, marker)
        : `no worktree of it is in ${MAIN}, so nothing proves this checkout made it`,
    branch: marker?.branch ?? claim?.branch.replace(/^origin\//, '') ?? found?.branch ?? (vouched ? proven.branch : null) ?? null,
    remote: claim?.branch.replace(/^origin\//, '') ?? marker?.branch ?? found?.branch ?? (vouched ? proven.branch : null) ?? null,
    dir,
    present: Boolean(dir && existsSync(dir)),
  };
  if (loss.refusal) {
    const tip = !found && loss.remote ? revision(`refs/remotes/origin/${loss.remote}`) : null;
    return tip ? { ...loss, onOrigin: commitLines([tip, '--not', baseRef(MAIN)]) ?? [] } : loss;
  }
  const remoteSha = loss.remote ? revision(`refs/remotes/origin/${loss.remote}`) : null;
  const localSha = loss.branch ? revision(`refs/heads/${loss.branch}`) : null;
  const head = loss.present ? revision('HEAD', dir) : null;
  const tips = [...new Set([head, localSha].filter(Boolean))];
  const unpushed = tips.length ? commitLines([...tips, '--not', baseRef(MAIN), ...(remoteSha ? [remoteSha] : [])]) : [];
  const onOrigin = remoteSha ? commitLines([remoteSha, '--not', baseRef(MAIN)]) : [];
  const status = loss.present
    ? git(['status', '--porcelain', '--untracked-files=all'], { cwd: dir, quiet: true, maxBuffer: READ_BUFFER })
    : null;
  const dirty = status?.status === 0 ? status.stdout.split('\n').filter(Boolean) : [];
  const untracked = dirty.filter((line) => line.startsWith('??')).length;
  return {
    ...loss,
    remoteSha,
    localSha,
    head,
    unpushed: unpushed ?? [],
    onOrigin: onOrigin ?? [],
    unread: [
      unpushed === null && 'its commits',
      onOrigin === null && 'its commits on origin',
      status && status.status !== 0 && `its files (${firstLine(status.stderr) || 'git status failed'})`,
    ].filter(Boolean),
    dirty,
    changed: dirty.length - untracked,
    untracked,
    pulls: pulls && remoteSha ? openPulls(loss.remote) : null,
  };
}

function staleRefusal(remote, unpushed) {
  if (unpushed?.length) return `its local branch ${remote} carries ${plural(unpushed.length, 'commit')} neither origin nor the base branch has`;
  return null;
}

function staleLoss(ctx, laneId, claim, keepRecord = false) {
  const remote = claim.branch.replace(/^origin\//, '');
  const found = findWorktree(MAIN, { id: claim.id });
  if (found?.branch === remote) return ticketLoss(ctx, laneId, claim.id, claim);
  const remoteSha = claim.tip;
  const localSha = revision(`refs/heads/${remote}`);
  const unpushed = localSha ? commitLines([localSha, '--not', baseRef(MAIN), remoteSha]) : [];
  return {
    ticket: claim.id,
    claim,
    stale: true,
    keepRecord,
    board: boardOnBase(ctx, claim.id),
    refusal: staleRefusal(remote, unpushed),
    branch: localSha ? remote : null,
    remote,
    dir: null,
    present: false,
    remoteSha,
    localSha,
    head: null,
    unpushed: unpushed ?? [],
    onOrigin: [],
    unread: unpushed === null ? ['its commits'] : [],
    dirty: [],
    changed: 0,
    untracked: 0,
    pulls: null,
  };
}

const lossOf = (ctx, laneId, loss, options) =>
  loss.stale ? staleLoss(ctx, laneId, loss.claim, loss.keepRecord) : ticketLoss(ctx, laneId, loss.ticket, loss.claim, options);

function isPaused(id) {
  return ['session', 'landing'].some((role) => {
    const session = sessionOfRole(id, role);
    if (!session || !paneAlive(paneOf(session), session.pid)) return false;
    return pausedSince(id, Date.parse(session.started) || Date.now(), STATE, role);
  });
}

function readLane(ctx, lane, claims, landed = []) {
  const mine = ctx.lane(lane.id);
  const own = claims.filter((c, i) => c.lane === mine && claims.findIndex((d) => d.id === c.id && d.lane === mine) === i);
  const session = sessionOf(lane.id);
  const tickets = own.map((c) => ticketLoss(ctx, lane.id, c.id, c));
  for (const claim of landed) {
    if (claim.lane !== mine || tickets.some((loss) => loss.ticket === claim.id && loss.remote === claim.branch.replace(/^origin\//, ''))) continue;
    tickets.push(staleLoss(ctx, lane.id, claim, claims.some((other) => other.id === claim.id)));
  }
  const named = TICKET_ID.test(session?.ticket ?? '') ? session.ticket : null;
  const namedDir = named ? (findWorktree(MAIN, { id: named })?.path ?? null) : null;
  const listed = (loss) => loss.ticket === named && loss.dir && namedDir && comparablePath(loss.dir) === comparablePath(namedDir);
  if (named && !own.some((c) => c.id === named) && !tickets.some(listed)) {
    const other = claims.find((c) => c.id === named);
    if (other) {
      tickets.push({ ticket: named, board: boardOnBase(ctx, named), refusal: `claimed by ${other.lane}, not by ${mine}` });
    } else if (findWorktree(MAIN, { id: named })) {
      tickets.push(ticketLoss(ctx, lane.id, named, null));
    }
  }
  const pane = paneOf(session);
  const live = session && paneAlive(pane, session.pid) ? { ...session, pane } : null;
  return { ...lane, entry: runningLane(lane.id), session: live, paused: isPaused(lane.id), tickets };
}

const digest = (value) => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12);

const fullState = (loss) =>
  JSON.stringify([loss.refusal, loss.head, loss.localSha, loss.remoteSha, loss.unpushed, loss.onOrigin, loss.dirty, loss.unread]);

export const listedKey = (read) =>
  `${digest(read.tickets.map((loss) => [loss.ticket, loss.head, loss.localSha, loss.remoteSha]))}-${digest(read.tickets.map(fullState))}`;

function sayCommits(lines) {
  for (const line of lines.slice(0, LISTED)) say(`      ${line.slice(0, 9)}${line.slice(40)}`);
  if (lines.length > LISTED) say(`      ... and ${lines.length - LISTED} more`);
}

function sayLosses(read) {
  const where = read.session ? `; its session ${read.paused ? 'is paused' : 'runs'} in ${paneLabel(read.session.pane)}` : '';
  say(`${read.name} (${read.id}): ${read.entry ? `runs (pid ${read.entry.pid})` : 'does not run'}${where}`);
  if (!read.tickets.length) say('  holds no ticket');
  for (const loss of read.tickets) {
    say(`  ${loss.ticket} (\`${loss.board.status}\` on the base branch), branch ${loss.branch ?? 'none'}, worktree ${loss.dir ?? 'none'}`);
    if (loss.stale && !loss.refusal) {
      say(
        `    a claim left behind: ${loss.claim.branch} at ${loss.remoteSha.slice(0, 9)} carries nothing the base branch lacks -- the abort deletes it`,
      );
    } else if (loss.stale) say(`    a claim left behind: ${loss.claim.branch} at ${loss.remoteSha.slice(0, 9)}, judged landed by --claims`);
    if (loss.refusal) {
      say(`    not this worker's to remove: ${loss.refusal}`);
      if (loss.onOrigin?.length) say(`    on origin: ${plural(loss.onOrigin.length, 'commit')} the base branch lacks`);
      sayCommits(loss.onOrigin ?? []);
      if (loss.stale) sayCommits(loss.unpushed);
      continue;
    }
    if (loss.unread.length) say(`    cannot be read: ${loss.unread.join(', ')}`);
    say(`    not pushed: ${plural(loss.unpushed.length, 'commit')}`);
    sayCommits(loss.unpushed);
    if (!loss.present) say('    not committed: nothing -- the worktree folder is gone');
    else say(`    not committed: ${plural(loss.changed, 'changed file')}, ${loss.untracked} untracked (files git ignores are not counted)`);
    if (!loss.remoteSha) {
      say('    on origin: no such branch -- nothing of this work is anywhere but here');
      continue;
    }
    say(`    on origin: the branch, ${plural(loss.onOrigin.length, 'commit')} the base branch lacks -- deleted there too`);
    sayCommits(loss.onOrigin);
    if (loss.pulls?.unknown) say(`    on GitHub: an open pull request could not be looked up (${loss.pulls.unknown})`);
    for (const number of loss.pulls?.numbers ?? []) say(`    on GitHub: the open pull request #${number} closes with the branch`);
  }
}

function askLine(prompt) {
  process.stdout.write(prompt);
  const buffer = Buffer.alloc(256);
  let text = '';
  for (;;) {
    let read;
    try {
      read = readSync(0, buffer, 0, buffer.length, null);
    } catch (error) {
      if (error.code !== 'EAGAIN') return null;
      sleep(100);
      continue;
    }
    if (read === 0) return text.trim() || null;
    text += buffer.toString('utf8', 0, read);
    if (text.includes('\n')) return text.split('\n')[0].trim();
  }
}

const verbsOf = (read) => {
  if (read.perTicket) {
    const section = read.section && read.section !== '-' ? read.section : workerNameOf(read.id);
    return {
      abort: `ticket-abort ${read.name}`,
      ...Object.fromEntries(['finish', 'stop', 'pause', 'resume'].map((verb) => [verb, `${verb} '${section}'`])),
    };
  }
  const prefix = read.id.startsWith('ticket-') ? 'ticket-' : '';
  return Object.fromEntries(['abort', 'finish', 'stop', 'pause', 'resume'].map((verb) => [verb, `${prefix}${verb} ${read.name}`]));
};

function ask(read) {
  const verbs = verbsOf(read);
  const script = flowCommand('lanes/worker.mjs');
  const tickets = read.tickets.map((loss) => loss.ticket).join(', ');
  say('What was meant?');
  say(
    `  abort  throw it away: the session ends at once${tickets ? `; worktree, instance, branch and claim of ${tickets} go, and it is back at its open status (todo or reopened)` : ''}` +
      (read.perTicket ? `; the other tickets of ${read.id} stay as they are and its worker goes on` : ''),
  );
  if (read.perTicket) say(`  (finish, stop and pause below act on the whole worker ${read.id}, every ticket it holds, not on ${read.name} alone)`);
  if (read.paused) {
    say(`  finish not while it is paused: resume carries the ticket to its pull request -- ${script} ${verbs.resume}`);
    say('  pause  it is paused already: left so, nothing is lost');
  } else {
    say(`  finish carry the ticket to its pull request first, then end: ${script} ${verbs.finish}`);
    say(`  stop   commit once and close the session, the ticket stays wip: ${script} ${verbs.stop}`);
    say(`  pause  hold it and lose nothing: ${script} ${verbs.pause}`);
  }
  return askLine('Type abort to throw it away; anything else changes nothing: ');
}

function shortTempGone(ticket) {
  try {
    return { removed: removeShortTemp(MAIN, ticket) };
  } catch (error) {
    return { left: `the TMPDIR of ${ticket} could not be removed (${error.message})` };
  }
}

function removeTicket(loss) {
  const done = [];
  const left = [];
  if (loss.remoteSha) {
    const pushed = git(
      ['push', '-q', `--force-with-lease=refs/heads/${loss.remote}:${loss.remoteSha}`, 'origin', `:refs/heads/${loss.remote}`],
      { quiet: true },
    );
    if (pushed.status !== 0) {
      say(
        `  ${loss.ticket}: its branch on origin was not deleted (${firstLine(pushed.stderr)}) -- it moved after it was read, ` +
          'or origin refused. Nothing more is removed: worktree, branch and claim stay; abort again to see what it holds now.',
      );
      return false;
    }
    done.push(`deleted ${loss.remote} on origin`);
  }
  if (loss.dir) {
    const result = teardownWorktree({
      mainRoot: MAIN,
      commonDir: gitPaths(MAIN).commonDir,
      dir: loss.dir,
      branch: loss.branch,
      slot: Object.hasOwn(loss, 'slot')
        ? loss.slot
        : loss.present
          ? slotOfWorktree(gitPaths(loss.dir))
          : (registeredInstances(gitPaths(MAIN).commonDir).find((entry) => comparablePath(entry.root) === comparablePath(loss.dir))
              ?.slot ?? null),
      force: true,
      verifyMerged: false,
      leftover: Boolean(loss.leftover),
    });
    if (result.refusal) left.push(result.refusal);
    done.push(...(result.done ?? []));
    left.push(...(result.left ?? []));
  } else if (loss.branch) {
    const result = deleteBranchIfExists(MAIN, loss.branch);
    done.push(...result.done);
    left.push(...result.left);
  }
  if (TICKET_ID.test(loss.ticket ?? '') && (!loss.dir || !existsSync(loss.dir)) && !findWorktree(MAIN, { id: loss.ticket })) {
    const tmp = shortTempGone(loss.ticket);
    if (tmp.removed) done.push(`removed its TMPDIR ${tmp.removed}`);
    if (tmp.left) left.push(tmp.left);
  }
  const record = loss.keepRecord ? null : forgetClaim(MAIN, loss.ticket, 'is aborted');
  if (loss.keepRecord) done.push(`its entry in TICKET-CLAIMS.json stays, for ${loss.keepWhy ?? `the open claim of ${loss.ticket} on another branch`}`);
  else if (record) left.push(`TICKET-CLAIMS.json on the coordination branch still names ${loss.ticket}: ${record}`);
  else done.push('its record in TICKET-CLAIMS.json is gone');
  const { status, home } = loss.board;
  const board =
    STARTABLE_STATUSES.includes(status)
      ? `the base branch has it at ${status}${home ? `, its place in the block ${home.name}` : ', with no place in a block of the plan'}`
      : `the base branch has it at \`${status}\`, which an abort does not change`;
  say(`  ${loss.ticket}: ${loss.stale ? 'its claim left behind is removed' : 'thrown away'} -- ${done.join('; ')}; ${board}`);
  for (const line of left) say(`  left: ${line}`);
  return left.length === 0;
}

function movedSince(loss) {
  if (loss.remote) {
    const remote = git(['ls-remote', 'origin', `refs/heads/${loss.remote}`], { quiet: true });
    if (remote.status !== 0) return `its branch on origin cannot be read (${firstLine(remote.stderr)})`;
    if ((remote.stdout.split('\t')[0] || null) !== loss.remoteSha) return 'its branch on origin moved';
  }
  if (loss.present && revision('HEAD', loss.dir) !== loss.head) return 'its worktree has a new commit';
  if (loss.branch && revision(`refs/heads/${loss.branch}`) !== loss.localSha) return 'its local branch moved';
  return null;
}

function throwAway(ctx, read, answered) {
  const moved = read.tickets.map((loss) => [loss.ticket, movedSince(loss)]).filter(([, why]) => why);
  if (moved.length) {
    for (const [ticket, why] of moved) say(`  ${ticket}: ${why} since the list was read`);
    say(`${read.name} (${read.id}): nothing was ended or removed -- abort again to see what it holds now`);
    return false;
  }
  thawRecorded(readLaneFile(STATE, read.id, 'frozen'), { kill: true });
  thawRecorded(readLaneFile(STATE, read.id, 'rest')?.frozen, { kill: true });
  const ended = endLane(read);
  thawRecorded(readMarkOf(read.id, 'landing', 'frozen'), { kill: true });
  const landingMarks = LANDING_MARKS.map((mark) => markPathOf(read.id, 'landing', mark));
  for (const path of [pausePath(read.id), pausedPath(read.id), restOf(read.id), frozenPathOf(read.id), stopPathOf(read.id), stoppedPathOf(read.id), reopenPathOf(read.id), ...landingMarks]) {
    rmSync(path, { force: true });
  }
  if (ended.running) {
    say(`${read.name} (${read.id}): ${ended.state}; nothing was removed while it runs -- abort again once it is gone`);
    return false;
  }
  say(`${read.name} (${read.id}): ${ended.state}${ended.note}`);
  const after = read.tickets.map((loss) => lossOf(ctx, read.id, loss, { pulls: false }));
  if (listedKey({ tickets: after }) !== answered) {
    say('  what it holds is not the list that was answered, so nothing was removed. Now:');
    sayLosses({ ...read, entry: null, session: null, tickets: after });
    say(`${read.name} (${read.id}): it no longer runs, so the next list is final -- abort again to see it and decide`);
    return false;
  }
  return read.tickets.map(removeTicket).every(Boolean);
}

function refuseInsideALane(verb = 'abort') {
  const lane = envOf('LANE');
  if (lane) fail(`${verb} is run from outside every worker's session, and this is ${lane}'s (FLOW_LANE) -- nothing was changed.`);
}

function landedClaims() {
  const landed = [];
  try {
    listClaims(MAIN, { landed });
  } catch (error) {
    fail(`the claims left behind could not be read, so nothing is aborted: ${firstLine(error.message)}`);
  }
  return landed;
}

export function abortLanes(
  ctx,
  lanes,
  argv,
  claims = openClaims({ strict: true }),
  { landed = landedClaims(), read: readOf = readLane, discard = throwAway, terminal = isatty(0) } = {},
) {
  const yes = argv.includes('--yes');
  const listed = argv.find((arg) => arg.startsWith('--listed='))?.slice('--listed='.length) ?? null;
  if (yes && listed === null) {
    fail('--yes needs --listed=<key>, the key of the list that was answered -- run it without --yes first; it prints both.');
  }
  if (listed !== null && lanes.length !== 1) fail('--listed names the list of one worker -- give its block.');
  const unasked = [];
  let declined = false;
  let failed = false;
  for (const lane of lanes) {
    const read = readOf(ctx, lane, claims, landed);
    sayLosses(read);
    if (!read.entry && !read.session && !read.tickets.length) {
      say('  nothing to abort');
      continue;
    }
    if (read.tickets.some((loss) => loss.refusal || loss.unread.length)) {
      say('  refused: an abort removes only what it has read and what its worker made here -- nothing was ended or removed, --yes included');
      failed = true;
      continue;
    }
    const key = listedKey(read);
    say(`  listed as ${key}`);
    if (listed !== null && listed.split('-')[0] !== key.split('-')[0]) {
      say(`  its commits or tickets are not those of the list that was answered (${listed}) -- nothing was changed`);
      unasked.push({ read, key });
      continue;
    }
    if (!yes && !terminal) {
      unasked.push({ read, key });
      continue;
    }
    if (!yes) {
      const answer = ask(read);
      if (answer !== 'abort') {
        say(`${read.name} (${read.id}): ${answer ? `"${answer}"` : 'no answer'} -- nothing was changed`);
        declined = true;
        continue;
      }
    }
    if (!discard(ctx, read, listed ?? key)) failed = true;
  }
  if (unasked.length) {
    say('');
    say('Nothing was changed. Put the list above to the operator with the verbs -- abort (throw it away), finish');
    say('(land the ticket first, then end), stop (commit and close, keep the ticket wip), pause (hold it, lose nothing) -- and only on abort run:');
    for (const { read, key } of unasked) say(`  ${flowCommand('lanes/worker.mjs')} ${verbsOf(read).abort} --yes --listed=${key}`);
  }
  if (failed) process.exit(1);
  if (declined || unasked.length) process.exit(NOT_ASKED);
}

function abort(wanted, argv) {
  refuseInsideALane();
  const ctx = context({ main: true });
  mkdirSync(STATE, { recursive: true });
  abortLanes(ctx, lanesFor(ctx, wanted), argv);
}

// The checkout a runtime folder belongs to; a folder of another name stands in for a runtime in a spec, its parent for the checkout.
const checkoutOfRuntime = (runtime) => rootOfRuntime(runtime) ?? dirname(runtime);

export function laneHolds(id, { runtime = STATE, claims = [], queue = [], host, parkedFor = (lane) => readParked(checkoutOfRuntime(runtime), lane) } = {}) {
  const holds = [];
  const session = sessionOf(id, runtime);
  if (sessionLive(session)) holds.push(`a session of ${session.ticket}`);
  const landing = landingOf(id, runtime);
  if (sessionLive(landing)) holds.push(`a landing session of ${landing.ticket}`);
  let records = [];
  try {
    records = parkedFor(id);
  } catch {}
  for (const record of records) holds.push(`${record.ticket} parked`);
  for (const name of ['reopen', 'stopped', 'stop']) {
    const mark = readLaneFile(runtime, id, name);
    if (mark) holds.push(`${mark.ticket ?? 'a ticket'} at a ${name} mark`);
  }
  const own = host ? `${host}/${id}` : null;
  for (const claim of claims) if (own ? claim.lane === own : String(claim.lane ?? '').endsWith(`/${id}`)) holds.push(`the claim of ${claim.id}`);
  for (const line of queue) if (own ? line.lane === own : String(line.lane ?? '').endsWith(`/${id}`)) holds.push(`a merge line for ${line.ticket ?? 'a ticket'}`);
  return [...new Set(holds)];
}

export function reapRemoved({ runtime = STATE, self = null, runners = liveRunners(runtime), ...held }) {
  const reaped = [];
  if (!existsSync(runtime) || held.claims?.unread) return reaped;
  for (const id of readdirSync(runtime).map((file) => laneOfFile(file, 'removing')).filter(Boolean)) {
    if (!isRemovableLane(id) || !readRemoving(runtime, id)) continue;
    if (runners.some((runner) => runner.id === id && runner.pid !== self)) continue;
    if (laneHolds(id, { runtime, ...held }).length) continue;
    removeLaneFiles(runtime, id);
    reaped.push(id);
  }
  return reaped;
}

export function closeLaneWindow(id, { tmux = (args) => run('tmux', args, { quiet: true }), own = process.env.TMUX_PANE } = {}) {
  const listed = tmux(['list-windows', '-a', '-F', '#{window_id}\t#{window_name}']);
  if (listed.status !== 0) return [];
  const mine = own ? (tmux(['display-message', '-p', '-t', own, '#{window_id}']).stdout ?? '').trim() : null;
  const closed = [];
  for (const line of (listed.stdout ?? '').split('\n')) {
    const [window, name] = line.split('\t');
    if (!window || name !== laneWindow(id) || window === mine) continue;
    if (tmux(['kill-window', '-t', window]).status === 0) closed.push(window);
  }
  return closed;
}

export function removeLaneNow(id, { runtime = STATE, closeWindow = closeLaneWindow } = {}) {
  const gone = removeLaneFiles(runtime, id);
  const windows = closeWindow(id);
  say(
    `${id}: removed -- ${plural(gone.length, 'file')} under ${RUNTIME_FOLDER}${windows.length ? `, its tmux window ${windows.join(', ')}` : ''}; the pools it listed stay, and ${id} is free for + Lane again`,
  );
  return gone;
}

export function removeCommand(ctx, id, argv, deps = {}) {
  const {
    runtime = STATE,
    claimsOf = () => openClaims({ strict: true, refused: 'nothing is removed' }),
    queueOf = queueEntries,
    runner = runningLane,
    heldNow = laneHeld,
    read = readLane,
    landed = landedClaims,
    abort = abortLanes,
    resumeIt = (lane) => resume(lane, [], { removing: true }),
    startIt = start,
    startingNow = (lane) => {
      const mark = liveStart(runtime, lane);
      return startingLanes([]).includes(lane) || Boolean(mark && mark.ended !== true);
    },
    remove = removeLaneNow,
    tmuxHere = Boolean(process.env.TMUX),
    parkedFor = undefined,
  } = deps;
  const resuming = argv.includes('--resume');
  const aborting = argv.includes('--abort');
  const yes = argv.includes('--yes');
  const listed = argv.find((arg) => arg.startsWith('--listed='))?.slice('--listed='.length) ?? null;
  if (resuming && aborting) fail('--resume and --abort are two answers: give one. Nothing was changed.', 2);
  if (aborting && yes && listed === null) {
    fail('--yes needs --listed=<key>, the key of the list that was answered -- run it without --yes first; it prints both.', 2);
  }
  if ((yes || listed !== null) && !aborting) fail('--yes and --listed answer --abort alone. Nothing was changed.', 2);
  const claims = claimsOf();
  const holds = laneHolds(id, { runtime, claims, queue: queueOf(), host: ctx.host, ...(parkedFor ? { parkedFor } : {}) });
  const verdict = removalOf({ runs: Boolean(runner(id)) || startingNow(id), holds: holds.length > 0, held: heldNow(id) });
  const name = workerNameOf(id);
  if (verdict === 'gone') {
    if (resuming || aborting) say(`${id}: it is not paused or stopped -- ${aborting ? '--abort' : '--resume'} changes nothing here`);
    remove(id);
    return 0;
  }
  if (verdict === 'finish') {
    if (resuming || aborting) say(`${id}: it is not paused or stopped -- ${aborting ? '--abort' : '--resume'} is not asked for`);
    writeFileSync(join(runtime, `finish-${id}`), '');
    markRemoving(runtime, id);
    say(
      `${id}: set to finish and marked "being removed" -- it lands every ticket in work${holds.length ? ` (${holds.join(', ')})` : ''}, takes nothing new, ` +
        'and its files go after its last landing',
    );
    if (!runner(id) && holds.length) {
      if (tmuxHere) startIt(id, [], { keepFinish: true });
      else say(`${id}: it does not run -- worker.mjs start ${id} inside tmux lets it land what it holds, then it goes`);
    }
    return 0;
  }
  const lane = { id, name };
  if (resuming) {
    writeFileSync(join(runtime, `finish-${id}`), '');
    markRemoving(runtime, id);
    say(`${id}: marked "being removed" and set to finish -- the resume carries its tickets on, it lands them, and its files go after its last landing`);
    resumeIt(id);
    return 0;
  }
  const claimsRead = read(ctx, lane, claims, landed());
  if (aborting && yes) {
    if (listedKey(claimsRead) !== listed) {
      say(`${id}: what it holds is not the list that was answered (${listed}) -- nothing was changed. Now:`);
      sayLosses(claimsRead);
      say(`  listed as ${listedKey(claimsRead)}`);
      return NOT_ASKED;
    }
    abort(ctx, [lane], ['--yes', `--listed=${listed}`], claims, { landed: landed() });
    if (runner(id)) {
      say(`${id}: its runner still runs -- nothing more was removed; remove it again once it is gone`);
      return 1;
    }
    remove(id);
    return 0;
  }
  const key = listedKey(claimsRead);
  sayLosses(claimsRead);
  say(`  listed as ${key}`);
  say('What was meant?');
  say(`  resume the tickets, then remove it: ${flowCommand('lanes/worker.mjs')} remove ${id} --resume`);
  say(`    (every paused or stopped ticket is carried on, the lane is set to finish and marked "being removed"; its files go after its last landing)`);
  say(`  abort the tickets and remove it at once: ${flowCommand('lanes/worker.mjs')} remove ${id} --abort --yes --listed=${key}`);
  say(`    (each ticket is thrown away as \`worker.mjs abort ${id}\` does: the session ends, worktree, project setup, branch and claim go; then the lane's files go)`);
  say('Nothing was changed.');
  return NOT_ASKED;
}

function removeLaneVerb(wanted, argv) {
  const id = String(wanted ?? '').toLowerCase();
  if (!isRemovableLane(id)) fail(`remove names a lane of the pools, lane-<n> -- "${wanted ?? ''}" is none. Nothing was changed.`, 2);
  refuseInsideALane('remove');
  const ctx = context({ main: true });
  mkdirSync(STATE, { recursive: true });
  const code = removeCommand(ctx, id, argv);
  if (code) process.exit(code);
}

const ticketLane = ticketLaneId;

function ticketOnBase(id) {
  if (!id || !TICKET_ID.test(id)) fail(`"${id ?? ''}" is no ticket ID.`);
  const show = git(['show', `${baseRef(MAIN)}:${ticketPathOf(id)}`], { quiet: true });
  if (show.status !== 0) fail(`${id}: no such ticket on the base branch of origin.`);
  return show.stdout.match(/^status: (\S+)/m)?.[1] ?? '?';
}

function ticketStartCommand(id, argv, { keepFinish = false } = {}) {
  const ctx = context({ main: true, flowGuard: true });
  if (!process.env.TMUX) fail('run this inside tmux: the worker gets a window of the current tmux session.');
  const status = ticketOnBase(id);
  const lane = ticketLane(id);
  const claims = openClaims().filter((c) => c.id === id);
  const own = claims.find((c) => c.lane === ctx.lane(lane));
  if (!own) {
    if (!STARTABLE_STATUSES.includes(status)) fail(`${id} is \`${status}\` on the base branch of origin -- only a todo or reopened ticket is started.`);
    const other = claims.find((c) => c.lane !== ctx.lane(lane));
    if (other) {
      say(`${id} is claimed by ${other.lane} on ${other.branch} since ${other.date}.`);
      say(`Take it over: ${flowCommand('lanes/worker.mjs')} ticket-takeover ${id}`);
      quit(4, `${id} is claimed by another lane (above)`);
    }
  }
  if (runningLane(lane)) {
    say(`${id} (${lane}): runs already -- left as it is`);
    return;
  }
  mkdirSync(STATE, { recursive: true });
  if (!keepFinish) for (const line of startAloneWarnings({ lane, own: Boolean(own), state: limitState(ctx.host) })) say(line);
  if (keepFinish) dropStopMarks(lane);
  else liftFinish(lane);
  const since = Date.now();
  const opened = openWindow({
    id: lane,
    name: id,
    args: [`--ticket ${id}`, `--model ${modelOf(argv)}`],
    label: own ? `opened, resumes ${id}` : `opened, claims ${id}`,
  });
  if (!opened) quit(1, 'its window could not be opened (above)');
  confirmStart(lane, `${id} (${lane})`, since);
}

// Start alone asks nothing: past the machine's or the account's lane limit, or with the week at the reserve line, it
// starts with a warning naming each; its claim warns of the reserve lines and the fit in the lane's pane.
function startAloneWarnings({ lane, own, state }) {
  const stop = own ? null : weekStopNow();
  const readable = !state.problem;
  const asks = startAsks({
    counts: readable ? questionLaneCounts({ lane, others: state.others }) : null,
    limits: readable ? { machine: state.machine.lanes, account: state.account.lanes, type: state.type } : null,
    stopText: stop ? describeStop({ stop }) : null,
    askReserve: !own,
  });
  return aloneWarnings(asks);
}

export const aloneWarnings = (asks) =>
  asks.map((ask) => `warning: ${ask.kind === 'limit' ? 'over the lane limit' : 'at the week reserve'} -- ${ask.text} -- Start alone goes ahead`);

function ticketPauseCommand(id) {
  const ctx = context({ main: true });
  ticketOnBase(id);
  mkdirSync(STATE, { recursive: true });
  pauseLane(ctx, { id: ticketLane(id), name: id });
}

function ticketResumeCommand(id, argv = []) {
  const ctx = context({ main: true, flowGuard: true });
  ticketOnBase(id);
  mkdirSync(STATE, { recursive: true });
  resumeGate(argv, { command: `ticket-resume ${id}`, ctx, lane: { id: ticketLane(id), name: id }, beyond: true });
  resumeLane(ctx, { id: ticketLane(id), name: id });
}

function ticketStopCommand(id) {
  const ctx = context({ main: true });
  ticketOnBase(id);
  mkdirSync(STATE, { recursive: true });
  stopLane(ctx, { id: ticketLane(id), name: id });
}

function ticketFinishCommand(id) {
  const ctx = context({ main: true });
  ticketOnBase(id);
  const lane = ticketLane(id);
  const session = sessionOf(lane);
  const live = session && paneAlive(paneOf(session), session.pid) ? session : null;
  const started = Date.parse(live?.started) || Date.now();
  if (live && [pausePath(lane), pausedPath(lane)].some((path) => markedSince(path, started))) {
    fail(
      `${id} is paused, or asked to pause, and ticket-finish takes no paused worker: ticket-resume carries it on to its ` +
        'pull request, ticket-abort throws it away. Nothing was changed.',
    );
  }
  if (!runningLane(lane) && !sessionsOfTicket(id).length && !parkedOf(lane).some((record) => record.ticket === id)) {
    fail(`${id} is not running: its worker ${lane} does not run, no session of it lives and ${lane} holds no parked record of it, so there is nothing to finish. Nothing was changed.`);
  }
  mkdirSync(STATE, { recursive: true });
  writeFileSync(join(STATE, `finish-${lane}`), '');
  let state = 'finishes after its ticket -- a session it runs is not interrupted';
  if (!runningLane(lane)) {
    const holder = live ? null : openClaims().find((c) => c.id === id && c.lane !== ctx.lane(lane));
    state = live
      ? `does not run, but a session of ${id} lives in ${paneLabel(paneOf(live))} -- ticket-start ${id} watches it again`
      : holder
        ? `does not run -- ${id} is claimed by ${holder.lane}, whose worker ticket-finish does not finish`
        : 'does not run';
  }
  say(`${id} (${lane}): ${state}`);
}

export function ticketAbortCommand(id, argv, deps = {}) {
  const {
    refuseInside = refuseInsideALane,
    makeContext = () => context({ main: true }),
    onBase = ticketOnBase,
    prepare = () => mkdirSync(STATE, { recursive: true }),
    readClaims = () => openClaims({ strict: true }),
    abort = abortLanes,
    starting = (ticket) => startOfTicket(STATE, ticket),
    endStart = abortStart,
    heldElsewhere = (ticket, mark, claims) => {
      const found = findWorktree(MAIN, { id: ticket });
      return startHeldElsewhere({
        sessions: sessionsOfTicket(ticket).length,
        parked: parkedOf(mark.lane).some((record) => record.ticket === ticket),
        otherClaim: claims.some((claim) => claim.id === ticket && claim.lane !== makeContext().lane(mark.lane)),
        marker: found ? markerOf(found) : null,
        lane: mark.lane,
      });
    },
  } = deps;
  refuseInside();
  const ctx = makeContext();
  onBase(id);
  prepare();
  let start = starting(id);
  if (start?.ended === true && heldElsewhere(id, start, readClaims())) {
    dropStart(STATE, start.lane, start.pid);
    start = null;
  }
  if (start) {
    const code = endStart(ctx, start, argv);
    if (code) process.exit(code);
    return;
  }
  const lane = ticketLane(id);
  const claims = readClaims();
  const all = claims.filter((c) => c.id === id);
  const others = all.filter((c) => c.lane !== ctx.lane(lane));
  const holder = sectionHolderOf(ctx, all);
  if (holder) {
    const read = ticketOfLaneRead(ctx, holder.lane, holder);
    return abort(ctx, [{ id: holder.lane, name: id }], argv, claims, {
      landed: [],
      read,
      discard: (c, one, answered) => throwAwayOfLane(c, one, answered),
    });
  }
  if (others.length) {
    fail(
      `${id} is claimed by ${others.map((c) => c.lane).join(', ')}, not by its own worker ${ctx.lane(lane)} -- ` +
        'ticket-abort ends that worker alone and removes only what it made, so nothing was changed, --yes included.',
    );
  }
  abort(ctx, [{ id: lane, name: id }], argv, claims);
}

export function sectionHolderOf(ctx, all) {
  if (all.length !== 1 || !all[0].lane.startsWith(`${ctx.host}/`)) return null;
  const lane = all[0].lane.slice(ctx.host.length + 1);
  return isPoolLaneId(lane) ? { ...all[0], lane } : null;
}

export function landingReason(ctx, holder, id, loss, deps = {}) {
  const {
    targets = () => sessionsOfTicket(id),
    slot = () => slotState(MAIN, ctx.lane(holder), { tickets: [id] }),
    runIn = (dir) => checkRunIn(dir, { matcher: landingRunOf }),
  } = deps;
  if (targets().some((target) => target.role === 'landing' && target.session.ticket === id)) return 'its landing session runs';
  try {
    const state = slot();
    if (state.holds) return 'it holds the merge slot';
    if (state.unread) return 'the merge queue could not be read, so it cannot be told that it is not landing';
  } catch (error) {
    return `the merge queue could not be read (${firstLine(error.message)}), so it cannot be told that it is not landing`;
  }
  const run = loss?.present ? runIn(loss.dir) : null;
  return run ? `${run.what} runs in its worktree (pid ${run.pid})` : null;
}

export function stackedOnTicket(id, { trees = () => worktreesOf(MAIN), marker = readMarker } = {}) {
  let found = [];
  try {
    found = trees();
  } catch {}
  return found
    .filter((entry) => entry.path)
    .map((entry) => marker(entry.path))
    .filter((one) => stackedOnOf(one)?.ticket === id)
    .map((one) => one.ticket ?? 'a worktree');
}

const stackedLine = (id, list) =>
  `${id} has ${list.join(', ')} stacked on it -- abort those first; nothing was ended, released or removed, --yes included.`;

const startingLine = (id, pid) => `${id} is being started (ticket-start.mjs runs, pid ${pid}) -- nothing was ended, released or removed, --yes included; abort it once its session is open.`;

const landingLine = (id, why) => `${id} is landing (${why}) -- nothing was ended, released or removed, --yes included.`;

export function ticketOfLaneRead(ctx, holder, claim, deps = {}) {
  const {
    lossFor = () => ticketLoss(ctx, holder, claim.id, claim),
    targets = () => sessionsOfTicket(claim.id),
    running = runningLane,
    landing = (loss) => landingReason(ctx, holder, claim.id, loss, { targets }),
    stacked = () => stackedOnTicket(claim.id),
    starting = () => startRunning(claim.id),
    state = STATE,
  } = deps;
  return () => {
    const loss = lossFor();
    const why = landing(loss);
    if (why) fail(landingLine(claim.id, why));
    const above = stacked();
    if (above.length) fail(stackedLine(claim.id, above));
    const starter = starting();
    if (starter) fail(startingLine(claim.id, starter));
    const live = targets().find((target) => target.role === 'session');
    const pane = live ? paneOf(live.session) : null;
    const started = Date.parse(live?.session.started) || Date.now();
    return {
      name: claim.id,
      id: holder,
      entry: running(holder),
      session: live ? { ...live.session, pane } : null,
      paused: live ? pausedSince(live.lane, started, state) : false,
      tickets: [loss],
      perTicket: true,
      section: claim.section,
    };
  };
}

const releaseTicketLine = (holder, id) =>
  run(process.execPath, [flowScript('lanes/merge-slot.mjs'), 'release', '--ticket', id], {
    env: { ...process.env, ...flowEnv({ LANE: holder }) },
    quiet: true,
  });

const namesTicket = (path, id, line) => {
  try {
    return readFileSync(path, 'utf8').split('\n')[line]?.trim() === id;
  } catch {
    return false;
  }
};

export function throwAwayOfLane(ctx, read, answered, deps = {}) {
  const holder = read.id;
  const id = read.name;
  const loss = read.tickets[0];
  const {
    state = STATE,
    moved = movedSince,
    reread = lossOf,
    remove = removeTicket,
    landing = (one) => landingReason(ctx, holder, id, one, { targets: () => targets(id) }),
    stacked = () => stackedOnTicket(id),
    starting = () => startRunning(id),
    parked = () => parkedOf(holder).find((rec) => rec.ticket === id),
    hold = (held) => updateParked(MAIN, holder, id, { held }),
    drop = () => dropParked(MAIN, holder, id),
    running = runningLane,
    targets = sessionsOfTicket,
    thaw = thawRecorded,
    close = closeSessionPane,
    takes = endTakes,
    wait = sleep,
    queued = () =>
      slotState(MAIN, ctx.lane(holder), { tickets: [id] }).entries.some((entry) => entry.lane === ctx.lane(holder) && entry.ticket === id),
    release = releaseTicketLine,
  } = deps;
  const why = moved(loss);
  if (why) {
    say(`  ${id}: ${why} since the list was read`);
    say(`${id} (${holder}): nothing was ended or removed -- abort again to see what it holds now`);
    return false;
  }
  const record = parked();
  const held = record?.held;
  const restore = () => {
    if (record) hold(held);
  };
  if (record) hold(ABORTING);
  const landed = landing(loss);
  if (landed) {
    restore();
    say(landingLine(id, landed));
    return false;
  }
  const started = starting();
  if (started) {
    restore();
    say(startingLine(id, started));
    return false;
  }
  if (running(holder)) addAborted(abortedPath(state, holder), { ticket: id, session: read.session?.session ?? null, paused: read.paused });
  const closed = [];
  for (const target of targets(id).filter((one) => one.role === 'session')) {
    const frozenPath = markPathOf(target.lane, 'session', 'frozen', state);
    const frozen = readLaneFile(state, target.lane, 'frozen');
    const own = frozen?.ticket === id;
    if (own) thaw(frozen, { kill: true });
    closed.push(`${target.lane}${close(target.lane, state)}`);
    for (const mark of ['pause', 'paused']) {
      const path = markPathOf(target.lane, 'session', mark, state);
      if (namesTicket(path, id, 1)) rmSync(path, { force: true });
    }
    if (own) rmSync(frozenPath, { force: true });
  }
  if (readLaneFile(state, holder, 'reopen')?.ticket === id) rmSync(reopenPathOf(holder, state), { force: true });
  say(`${id} (${holder}): its session is ended${closed.length ? ` (${closed.join('; ')})` : ''}; the lane's other tickets are untouched`);
  const after = reread(ctx, holder, loss, { pulls: false });
  const endLine = () => {
    const ended = takes(id);
    if (ended) wait(1500);
    let hasLine;
    try {
      hasLine = queued();
    } catch (error) {
      return { ended, released: false, failed: `the queue could not be read: ${firstLine(error.message)}` };
    }
    if (!hasLine) return { ended, released: false, failed: null };
    const result = release(holder, id);
    return { ended, released: result?.status === 0, failed: result?.status === 0 ? null : firstLine(`${result?.stderr ?? ''}${result?.stdout ?? ''}`) || `exit ${result?.status}` };
  };
  if (listedKey({ tickets: [after] }) !== answered) {
    if (record) restore();
    else endLine();
    say('  what it holds is not the list that was answered, so nothing was removed. Now:');
    sayLosses({ ...read, entry: null, session: null, tickets: [after] });
    say(`${id} (${holder}): its session is gone, so the next list is final -- abort again to see it and decide`);
    return false;
  }
  const line = endLine();
  if (line.failed !== null) {
    say(`${id} (${holder}): its merge line could not be released (${line.failed}) -- nothing was removed; abort again`);
    return false;
  }
  say(`${id} (${holder}): ${line.ended ? 'its merge-slot take is ended; ' : ''}${line.released ? 'its merge line is released' : 'it had no merge line'}`);
  const fresh = [];
  const live = targets(id).filter((one) => one.session);
  if (live.length) fresh.push(`a session of it lives (${live.map((one) => one.lane).join(', ')})`);
  const nowLanding = landing(loss);
  if (nowLanding) fresh.push(`it is landing (${nowLanding})`);
  const above = stacked();
  if (above.length) fresh.push(`${above.join(', ')} stacked on it`);
  const startedNow = starting();
  if (startedNow) fresh.push(`ticket-start.mjs runs for it (pid ${startedNow})`);
  const now = parked();
  if (now && now.held !== ABORTING) fresh.push('it was parked meanwhile');
  if (fresh.length) {
    restore();
    say(`${id} (${holder}): ${fresh.join('; ')} since the list was answered -- nothing was removed; abort again`);
    return false;
  }
  const done = remove(loss);
  if (done) drop();
  return done;
}

const claimSubject = (id) => `docs(tasks): start ${id.toLowerCase()} (${id})`;

export const startKey = (rec) => `${digest(['start', rec.ticket, rec.pid])}-${digest([rec.branch, rec.dir])}`;

const registeredSlotOf = (dir) =>
  registeredInstances(gitPaths(MAIN).commonDir).find((entry) => comparablePath(entry.root) === comparablePath(dir))?.slot ?? null;

export function startLoss(ctx, rec, deps = {}) {
  const {
    fetch = () => fetchOrigin(MAIN),
    rev = revision,
    lines = commitLines,
    slotOf = registeredSlotOf,
    board = boardOnBase,
    exists = existsSync,
    claimsOf = () => openClaims(),
  } = deps;
  const { ticket: id, branch, dir } = rec;
  if (branch) {
    const failed = fetch();
    if (failed) return { unread: `origin could not be read (${firstLine(failed)}), so what the start pushed cannot be told` };
  }
  const remoteSha = branch ? rev(`refs/remotes/origin/${branch}`) : null;
  const read = remoteSha ? lines([remoteSha, '--not', baseRef(MAIN)]) : [];
  const onOrigin = read ?? [];
  const own = read !== null && onOrigin.every((line) => line.slice(41) === claimSubject(id));
  const claims = branch ? claimsOf() : [];
  const named = (claim) => String(claim.branch).replace(/^origin\//, '');
  const mine = !claims.unread && claims.some((claim) => claim.id === id && named(claim) === branch);
  const others = claims.some((claim) => claim.id === id && named(claim) !== branch);
  const foreign = Boolean(remoteSha && !own);
  const keepWhy = foreign
    ? `the branch ${branch} on origin, which carries work beyond this start's claim`
    : others
      ? `the open claim of ${id} on another branch`
      : !mine
        ? branch
          ? `no open claim of ${id} on ${branch} is known to be this start's`
          : `its start had not named a branch yet, so no claim is known to be this start's`
        : null;
  return {
    ticket: id,
    claim: null,
    board: board(ctx, id),
    refusal: null,
    branch,
    remote: branch,
    dir,
    present: Boolean(dir && exists(dir)),
    remoteSha: remoteSha && own ? remoteSha : null,
    kept: foreign ? { sha: remoteSha, commits: onOrigin, unread: read === null } : null,
    keepRecord: keepWhy !== null,
    keepWhy,
    slot: dir ? slotOf(dir) : null,
    leftover: true,
    unpushed: [],
    onOrigin,
  };
}

export function unlockWorktree(dir, { cwd = MAIN } = {}) {
  return git(['worktree', 'unlock', dir], { quiet: true, cwd });
}

export const startProcessOf = (procs, rec) => {
  const proc = procs.find((one) => one.pid === rec.pid);
  if (!proc) return { kind: 'absent' };
  const words = String(proc.args).split(/\s+/);
  if (!words.some((word) => word.endsWith('ticket-start.mjs'))) return { kind: 'other', proc };
  if (!words.includes(rec.ticket)) return { kind: 'unsure', proc };
  const began = Date.parse(proc.start);
  const marked = Date.parse(rec.at ?? rec.since);
  return Number.isFinite(began) && Number.isFinite(marked) && began > marked + 1000 ? { kind: 'unsure', proc } : { kind: 'start', proc };
};

const sameStart = (mark, rec) => Boolean(mark) && mark.pid === rec.pid && mark.ticket === rec.ticket && mark.phase !== 'session';

export function abortStart(ctx, rec, argv, deps = {}) {
  const {
    state = STATE,
    unlock = unlockWorktree,
    reread = () => liveStart(state, rec.lane),
    listing = psListing,
    signal = trySignal,
    wait = sleep,
    remove = removeTicket,
    lossOf: lossFor = startLoss,
    running = runningLane,
    terminal = isatty(0),
    ask: askFor = askLine,
    waitMs = 30_000,
  } = deps;
  const yes = argv.includes('--yes');
  const listed = argv.find((arg) => arg.startsWith('--listed='))?.slice('--listed='.length) ?? null;
  if (yes && listed === null) {
    fail('--yes needs --listed=<key>, the key of the list that was answered -- run it without --yes first; it prints both.');
  }
  const id = rec.ticket;
  if (rec.ended === null) {
    say(`${id} (${rec.lane}): whether its start runs cannot be told (ps could not be read) -- nothing was ended or removed; abort again`);
    return 1;
  }
  const key = startKey(rec);
  const since = rec.since ? new Date(rec.since).toTimeString().slice(0, 5) : 'an unknown time';
  say(
    rec.ended
      ? `${id} (${rec.lane}): its start ended in ${PHASE_WORDS[rec.phase]} (ticket-start.mjs pid ${rec.pid} is gone) and left what it made`
      : `${id} (${rec.lane}): its start runs (${PHASE_WORDS[rec.phase]} since ${since}, ticket-start.mjs pid ${rec.pid})`,
  );
  say(
    `  the abort ${rec.ended ? 'removes' : 'ends it with its whole process tree and removes'} what it made: the claim, the worktree, the branch, the project's setup`,
  );
  say(`  listed as ${key}`);
  const command = `${flowCommand('lanes/worker.mjs')} ticket-abort ${id} --yes --listed=${key}`;
  if (listed !== null && listed !== key) {
    say(`  its start is not the one that was answered (${listed}) -- nothing was changed`);
    say(`  ${command}`);
    return NOT_ASKED;
  }
  if (!yes) {
    if (!terminal) {
      say('');
      say('Nothing was changed. Put the start above to the operator; only on abort run:');
      say(`  ${command}`);
      return NOT_ASKED;
    }
    const answer = askFor('Type abort to end the start and remove what it made; anything else changes nothing: ');
    if (answer !== 'abort') {
      say(`${id} (${rec.lane}): ${answer ? `"${answer}"` : 'no answer'} -- nothing was changed`);
      return NOT_ASKED;
    }
  }
  const gone = (why) => {
    say(`${id}: ${why} -- nothing was ended or removed; abort again, which lists what is there now`);
    return 1;
  };
  let mark = reread();
  if (!sameStart(mark, rec)) return gone('its start has ended meanwhile');
  if (mark.ended === null) return gone('whether its start runs cannot be told (ps could not be read)');
  let ended = mark.ended;
  if (!ended) {
    const procs = listing();
    if (!procs) return gone('the process list could not be read (ps)');
    const found = startProcessOf(procs, rec);
    if (found.kind === 'unsure') return gone(`pid ${rec.pid} runs, but it cannot be told to be this start (${shortCmd(found.proc.args)})`);
    if (found.kind === 'start') {
      const lanePath = abortedPath(state, rec.lane);
      const recorded = running(rec.lane);
      if (recorded) addAborted(lanePath, { ticket: id, session: null, paused: false });
      const result = endTree(rec.pid, { listing, signal, sleep: wait, waitMs });
      if (result.unread || result.unstable || result.left.length) {
        if (recorded && !result.signalled) dropAborted(lanePath, id);
        say(
          `${id}: ${result.unread ? 'the process list could not be read while it ended' : result.unstable ? 'its processes did not hold still' : `still alive: pid ${result.left.join(', ')}`} -- ` +
            'nothing was removed while something of the start may still write; abort again once it is gone',
        );
        return 1;
      }
      say(`${id}: its start is ended -- ${plural(result.ended.length, 'process', 'processes')} (ticket-start.mjs and everything it started), none left`);
    } else {
      ended = true;
      say(`${id}: its start is gone already`);
    }
  }
  mark = reread();
  if (!sameStart(mark, rec)) return gone('its start has ended meanwhile');
  const loss = lossFor(ctx, rec);
  if (loss.unread) {
    say(`${id}: ${loss.unread} -- nothing was removed; abort again`);
    return 1;
  }
  if (loss.dir) unlock(loss.dir);
  const done = remove(loss);
  if (loss.kept) {
    say(
      loss.kept.unread
        ? `  ${id}: its branch ${loss.remote} on origin stays: its commits could not be read, so it counts as carrying work beyond this start's claim`
        : `  ${id}: its branch ${loss.remote} on origin stays: it carries ${plural(loss.kept.commits.length, 'commit')} beyond the base branch, not only the claim of this start`,
    );
    sayCommits(loss.kept.commits);
    say(`  the branch and its claim stay: release them with ${flowCommand('lanes/ticket-start.mjs')} --release ${id}, or take them over with worker.mjs ticket-takeover ${id}`);
  }
  if (!done) return 1;
  dropStart(state, rec.lane, rec.pid);
  return 0;
}

function ticketTakeoverCommand(id, argv) {
  const ctx = context();
  const status = ticketOnBase(id);
  const lane = ticketLane(id);
  const claims = openClaims().filter((c) => c.id === id && c.lane !== ctx.lane(lane));
  if (!claims.length)
    fail(`${id} (\`${status}\` on the base branch) has no open claim of another worker -- start it with ticket-start.`);
  if (argv.includes('--adopt') || argv.includes('--discard')) {
    const running = claims.find((c) => c.lane.startsWith(`${ctx.host}/`) && runningLane(c.lane.slice(ctx.host.length + 1)));
    if (running) fail(`its worker ${running.lane} runs on this machine -- stop it first, or abort it to throw its work away.`);
    const live = sessionsOfTicket(id)[0];
    if (live) fail(`a session of ${id} lives on this machine (${live.lane}) -- stop it first, or abort it to throw its work away.`);
    const args = argv.includes('--adopt') ? [id, '--adopt'] : ['--release', id, '--hard'];
    const result = ticketStart(args, lane);
    say(`${result.stdout ?? ''}${result.stderr ?? ''}`.trim());
    if (result.status !== 0) process.exit(1);
    if (argv.includes('--adopt'))
      say(`${id} is ${lane}'s now; ${flowCommand('lanes/worker.mjs')} ticket-start ${id} works it to the end.`);
    return;
  }
  for (const c of claims) {
    const last = git(['log', '-1', '--format=%cI %s', `origin/${c.branch.replace(/^origin\//, '')}`], {
      quiet: true,
    }).stdout.trim();
    say(`${id} is claimed by ${c.lane} on ${c.branch}, since ${c.date}; last commit: ${last}`);
  }
  say(`adopt:   ${flowCommand('lanes/worker.mjs')} ticket-takeover ${id} --adopt`);
  say(`discard: ${flowCommand('lanes/worker.mjs')} ticket-takeover ${id} --discard`);
}

function tellText(words) {
  const text = words.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) fail('ticket-tell needs a text: worker.mjs ticket-tell <ID> <text>');
  if (/\p{Cc}/u.test(text)) fail('the text holds a control character, which tmux would send as a key -- nothing was told.');
  if (/^[/!#]/.test(text)) {
    fail(`the text starts with ${text[0]}, which turns the prompt into a command, not a message -- start it with a word.`);
  }
  if (text.endsWith('\\')) fail('the text ends with \\, which turns the Enter after it into a line break -- end it otherwise.');
  if (WAITS_FOR_AN_ANSWER.test(`\u276f ${text}`)) {
    fail('the text, typed after the prompt, reads as an open dialog, and the guard would refuse it -- say it in other words.');
  }
  return text;
}

function sessionsOfTicket(id) {
  if (!existsSync(STATE)) return [];
  const files = readdirSync(STATE).sort();
  const of = (kind, role, read) =>
    files
      .map((file) => laneOfFile(file, kind))
      .filter(Boolean)
      .map((lane) => ({ lane, role, session: read(lane) }))
      .filter(({ session }) => session?.ticket === id && paneAlive(paneOf(session), session.pid));
  return [...of('session', 'session', (lane) => sessionOf(lane)), ...of('landing', 'landing', (lane) => landingOf(lane))];
}

export function inboxOf({ id, status, claim, host }) {
  const refused = (refusal) => ({ refusal });
  if (status === null) return refused(`${id}: no such ticket on the base branch of origin.`);
  if (CLOSED_STATUSES.includes(status)) {
    return refused(`${id} is \`${status}\` on the base branch of origin and no session of it runs -- no worker would read it.`);
  }
  if (claim) {
    if (!claim.lane.startsWith(`${host}/`)) {
      return refused(`${id} is claimed by ${claim.lane}, a worker of another machine -- its inbox is on that machine.`);
    }
    const lane = claim.lane.slice(host.length + 1);
    if (!isPoolLaneId(lane) && lane !== ticketLane(id)) {
      return refused(`${id} is claimed by ${claim.lane}, a session no worker starts -- no inbox of it is ever read.`);
    }
    return { lane };
  }
  return { lane: ticketLane(id) };
}

export const inboxNote = (lane) =>
  lane.startsWith('ticket-')
    ? `the inbox of the ticket, ${RUNTIME_FOLDER}/${lane}.md, which the next session started on it reads at its start, in whichever lane`
    : `the inbox of ${lane}, ${RUNTIME_FOLDER}/${lane}.md, which its next session reads at its start`;

function inboxLaneOf(ctx, id) {
  const status = ticketOnBase(id);
  const claim = CLOSED_STATUSES.includes(status) ? null : openClaims().find((c) => c.id === id);
  const found = inboxOf({ id, status, claim, host: ctx.host });
  if (found.refusal) fail(found.refusal);
  return found.lane;
}

export function tellArguments(words) {
  const inbox = words[0] === '--inbox';
  const rest = inbox ? words.slice(1) : words;
  return { inbox, words: rest[0] === '--' ? rest.slice(1) : rest };
}

function ticketTellCommand(id, rest, inbox = false) {
  requireMainCheckout();
  if (!id) fail('ticket-tell needs a ticket ID and a text: worker.mjs ticket-tell [--inbox] <ID> <text>');
  if (!TICKET_ID.test(id)) fail(`"${id}" is no ticket ID.`);
  const text = tellText(rest);
  const live = inbox ? [] : sessionsOfTicket(id);
  if (live.length > 1) {
    fail(`${id} has ${live.length} running sessions, of ${live.map((one) => one.lane).join(' and ')} -- end the stale one first.`);
  }
  if (live.length) {
    const [{ lane, role, session }] = live;
    const started = Date.parse(session.started) || Date.now();
    if (['pause', 'paused'].some((mark) => markedSince(markPathOf(lane, role, mark), started))) {
      fail(`${id} (${lane}): is paused, or asked to pause -- a message would wake it with its instance down. Resume it first.`);
    }
    const told = tellSession(session, text);
    if (!told.sent) {
      fail(`${id} (${lane}): not told -- ${told.why}.${untoldHint(told, 'tell again')}`);
    }
    say(`${id} (${lane}): told in ${paneLabel(paneOf(session))}: ${text}`);
    return;
  }
  const ctx = context({ main: true });
  const lane = inboxLaneOf(ctx, id);
  appendInbox(STATE, `${lane}.md`, inboxLine(text, { ticket: id }));
  say(`${id}: ${inbox ? 'left in' : 'no session of it runs -- left in'} ${inboxNote(lane)}: ${text}`);
}

export function tellWords(words) {
  const rest = words[0] === '--' ? words.slice(1) : [...words];
  const target = rest.shift() ?? null;
  let ticket = null;
  if (rest[0] === '--ticket') {
    rest.shift();
    ticket = rest.shift() ?? '';
  }
  if (rest[0] === '--') rest.shift();
  return { target, ticket, text: rest.join(' ') };
}

function tellCommand(words) {
  requireMainCheckout();
  const { target, ticket, text } = tellWords(words);
  if (!target || !text.trim() || ticket === '') fail('tell needs a target and a text: worker.mjs tell <all|lane-<n>> [--ticket <ID>] <text>');
  const plan = tellPlan({ target, ticket, text, lanes: machineLanes(), statusOf: statusReader(ticketsOnBase(MAIN)) });
  if (plan.refusal) fail(plan.refusal);
  appendInbox(STATE, plan.name, plan.line);
  say(`${RUNTIME_FOLDER}/${plan.name} now reads:`);
  say(readFileSync(join(STATE, plan.name), 'utf8').trimEnd());
}

function readSkipped(id, runtime = STATE) {
  const path = laneFilePath(runtime, id, 'skipped');
  if (!existsSync(path)) return [];
  return readLaneFile(runtime, id, 'skipped') ?? [{ id: '?', reason: `${path} cannot be read` }];
}

const localTime = (iso) => (Date.parse(iso) ? new Date(iso).toLocaleString('sv-SE').slice(0, 16) : 'unknown');

function lastWrite(session) {
  let newest = null;
  for (const one of session.transcript ? sessionRuns(session.transcript) : []) {
    let at;
    try {
      at = statSync(one.path).mtimeMs;
    } catch {
      continue;
    }
    if (!newest || at > newest.at) newest = { at, byAgent: one.kind !== 'main' };
  }
  return newest;
}

function paneWindow(pane) {
  const shown = run('tmux', ['display-message', '-p', '-t', pane, '#{window_name}'], { quiet: true });
  return (shown.status === 0 ? (shown.stdout ?? '').trim() : '') || null;
}

const labelOfPane = (pane, window) => (window ? `the pane ${pane} of ${window}` : `the pane ${pane}`);

function paneLabel(pane) {
  return labelOfPane(pane, paneWindow(pane));
}

function queueEntries() {
  return parseQueue(coordinationText(QUEUE_FILE))
    .filter((entry) => entry.lane !== null)
    .map(({ lane, ticket }) => ({ lane, ticket }));
}

function parkedOf(id) {
  try {
    return readParked(MAIN, id);
  } catch {
    return [];
  }
}

function placeOf(queue, lane, ticket) {
  const lines = queue.map((one) => (typeof one === 'string' ? { lane: one, ticket: null } : one));
  return lines.findIndex((one) => one.lane === lane && (ticket ? one.ticket === ticket : !one.ticket || one.ticket === '-'));
}

function markedSince(path, started) {
  try {
    return statSync(path).mtimeMs >= started;
  } catch {
    return false;
  }
}

const pausedSince = (id, started, runtime = STATE, role = 'session') => markedSince(markPathOf(id, role, 'paused', runtime), started);

function markedAt(path) {
  try {
    return statSync(path).mtime.toISOString();
  } catch {
    return null;
  }
}

const isoOf = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

function waitOf(id, now, runtime) {
  const wait = readLaneFile(runtime, id, 'wait');
  return wait ? { until: isoOf(wait.until), why: wait.why, active: wait.until > now && isLaneProcess(wait.pid, id) } : null;
}

const linesAhead = (n) => `${n} line${n === 1 ? '' : 's'}`;

export function activityOf({ queue = null, check = null, minutes = 0, byAgent = false, lastWrite = null } = {}) {
  const wrote = lastWrite
    ? `the ${byAgent ? 'last write was by one of its agents' : 'session last wrote'} ${duration(minutes)} ago`
    : `nothing written since it started ${duration(minutes)} ago`;
  if (queue > 1) {
    return {
      word: `waits in the queue (number ${queue})`,
      why: `number ${queue} in the merge queue, behind ${linesAhead(queue - 1)}; ${wrote}`,
    };
  }
  const holds = queue === 1;
  if (holds && check) {
    return { word: 'gates', why: `it is first in the merge queue and ${check.what} runs in its worktree as process ${check.pid}` };
  }
  if (minutes < QUIET_MINUTES) {
    return { word: 'works', why: `${wrote}${holds ? ', and it is first in the merge queue' : ''}` };
  }
  if (holds) {
    return {
      word: 'quiet, holds the slot',
      urgent: true,
      why: `nothing written by the session or its agents for ${duration(minutes)} while it is first in the merge queue, and no gate or test process runs in its worktree`,
    };
  }
  return { word: 'quiet', urgent: true, why: `nothing written by the session or its agents for ${duration(minutes)}` };
}

function sessionFacts(id, session, { runtime, lane, queue, now, limit, exact = true, role = 'session' }) {
  if (!session?.ticket) return null;
  const pane = paneOf(session);
  const facts = {
    ticket: session.ticket,
    branch: session.branch ?? null,
    dir: session.dir ?? null,
    session: session.session ?? null,
    name: session.name ?? null,
    pane,
    pid: session.pid ?? null,
    transcript: session.transcript ?? null,
    started: session.started ?? null,
    paneAlive: paneAlive(pane, session.pid),
    ...(role === 'landing' ? { fix: Boolean(session.fix) } : {}),
  };
  if (!facts.paneAlive) return facts;
  const started = Date.parse(session.started) || now;
  const wrote = lastWrite(session);
  const minutes = Math.max(0, Math.floor((now - (wrote?.at ?? started)) / 60e3));
  const at = placeOf(queue, lane, exact ? session.ticket : null);
  const dialog = dialogOf(pane);
  const live = {
    ...facts,
    window: paneWindow(pane),
    lastWrite: wrote ? isoOf(wrote.at) : null,
    byAgent: Boolean(wrote?.byAgent),
    minutes,
    asks: dialog.asks,
    screen: dialog.screen,
    paused: pausedSince(id, started, runtime, role),
    quiet: minutes >= QUIET_MINUTES,
    limit,
    queue: at === -1 ? null : at + 1,
    check: at === 0 ? checkRunIn(session.dir) : null,
  };
  return { ...live, activity: activityOf(live) };
}

const refusedWords = (one) =>
  `${one.position === null ? 'not queued' : `number ${one.position}`}, take refused: ${one.refused.line}${one.refused.state === NEEDS_INPUT_STATE ? ' -- the lane parks it at needs-input' : ''}`;

const refusedReading = (refused) =>
  refused ? { line: refused.line ?? null, text: refused.text ?? null, at: refused.at ?? null, state: refused.state, wakes: refused.wakes ?? 0 } : null;

function parkedReading(records, landing, queue, lane) {
  return records.map((record) => {
    const at = placeOf(queue, lane, record.ticket);
    const queued = at !== -1 && typeof queue[at] !== 'string' && queue[at].ticket === record.ticket;
    return {
      ticket: record.ticket,
      title: record.title ?? null,
      position: queued ? at + 1 : null,
      landing: landing?.ticket === record.ticket,
      held: record.held ?? null,
      problem: record.problem ?? null,
      refused: refusedReading(record.refused),
      parkedAt: record.parkedAt ?? null,
    };
  });
}

function waitsReading(runner, records, runtime) {
  const mark = runner ? waitMarkOf(runtime, runner) : null;
  if (!mark) return null;
  const titles = new Map(records.map((record) => [record.ticket, record.title ?? null]));
  return { at: mark.at, room: mark.room, tickets: mark.tickets.map((ticket) => ({ ticket, title: titles.get(ticket) ?? null })) };
}

export const waitsWords = (waits) =>
  waits.room ? 'waits for a free lane slot' : `waits for its parked tickets: ${waits.tickets.map((one) => one.ticket).join(', ')}`;

export function feedOfLane({ kind, what, pools }) {
  if (kind === 'pool') {
    return { kind: 'list', label: (pools ?? []).join(' → ') || 'no pool' };
  }
  if (kind === 'ticket') return what ? { kind: 'ticket', label: what } : null;
  return null;
}

export function ticketStatesOf({ session, landing, parked, reopen, claim, claims, resting = false }) {
  const ids = [];
  const note = (id) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  if (session?.paneAlive) note(session.ticket);
  if (landing?.paneAlive) note(landing.ticket);
  for (const one of parked ?? []) note(one.ticket);
  note(reopen?.ticket);
  const claimIds = (claims ?? (claim ? [claim] : [])).map((one) => one.id);
  claimIds.forEach(note);
  const sessionFacts = session ? { ticket: session.ticket, alive: Boolean(session.paneAlive), resting, paused: session.paused, queue: session.queue } : null;
  const landingFacts = landing ? { ticket: landing.ticket, alive: Boolean(landing.paneAlive), paused: landing.paused } : null;
  return ids.map((id) => ({
    id,
    state: heldState({
      id,
      session: sessionFacts,
      landing: landingFacts,
      parked: (parked ?? []).map((one) => one.ticket),
      reopen: reopen?.ticket ?? null,
    }),
  }));
}

function laneOf(id, { kind, block = null, what = null, runner }, context) {
  const { runtime, host, claims, queue, now, parkedFor, limitOf } = context;
  const lane = `${host}/${id}`;
  const session = sessionOf(id, runtime);
  const claim = claims.find((one) => one.lane === lane) ?? null;
  const laneClaims = claims.filter((one) => one.lane === lane);
  const landing = landingOf(id, runtime);
  let parkedRecords = [];
  try {
    parkedRecords = parkedFor(id);
  } catch {}
  const marks = {
    finish: finishAsked(id, runtime),
    stop: readLaneFile(runtime, id, 'stop'),
    stopped: readLaneFile(runtime, id, 'stopped'),
    frozen: readLaneFile(runtime, id, 'frozen'),
    reopen: readLaneFile(runtime, id, 'reopen'),
    pause: markedAt(pausePath(id, runtime)),
    paused: markedAt(pausedPath(id, runtime)),
    landingPause: markedAt(markPathOf(id, 'landing', 'pause', runtime)),
    landingPaused: markedAt(markPathOf(id, 'landing', 'paused', runtime)),
    landingFrozen: readLaneFile(runtime, id, 'landing-frozen'),
    landingStop: readLaneFile(runtime, id, 'landing-stop'),
    landingStopped: readLaneFile(runtime, id, 'landing-stopped'),
    wait: waitOf(id, now, runtime),
    end: session ? endMarkOf(id, session, runtime) : null,
    ended: readLaneFile(runtime, id, 'lane-ended'),
    skipped: readSkipped(id, runtime),
  };
  const resting = existsSync(restOf(id, runtime));
  const sessionRead = sessionFacts(id, session, { runtime, lane, queue, now, limit: marks.wait?.active ?? false });
  if (sessionRead) sessionRead.resting = resting && sessionRead.paneAlive;
  const landingRead = landing ? { ...sessionFacts(id, landing, { runtime, lane, queue, now, limit: marks.wait?.active ?? false, role: 'landing' }), end: endMarkOf(id, landing, runtime, 'landing-end') } : null;
  const parkedRead = parkedReading(parkedRecords, landing, queue, lane);
  const waits = waitsReading(runner, parkedRecords, runtime);
  const tickets = ticketStatesOf({
    session: sessionRead,
    landing: landingRead,
    parked: parkedRead,
    reopen: marks.reopen,
    claim,
    claims: laneClaims,
    resting: Boolean(sessionRead?.resting),
  });
  const assigned = kind === 'pool' ? poolOfLane(runtime, id) : null;
  const pool = assigned?.pool ?? null;
  const pools = kind === 'pool' ? lanePools(runtime, id) : [];
  const starting = liveStart(runtime, id);
  return {
    id,
    kind,
    start: starting && starting.ended !== true ? { ticket: starting.ticket, phase: starting.phase, since: starting.since, at: starting.at } : null,
    removing: readRemoving(runtime, id),
    displayName: readLaneName(runtime, id),
    pools,
    poolName: assigned?.name ?? null,
    block,
    what,
    lane,
    feed: feedOfLane({ kind, what, pools: kind === 'pool' ? pools : undefined }),
    pool,
    tickets,
    limit: limitOf(id),
    resumePending: readResume(runtime, id),
    ticket: claim ? { id: claim.id, branch: claim.branch } : null,
    runs: Boolean(runner),
    pid: runner?.pid ?? null,
    waits,
    marks,
    session: sessionRead,
    landing: landingRead,
    parked: parkedRead,
  };
}

const hostOfLane = (lane) => lane.slice(0, lane.lastIndexOf('/')) || lane;
const ticketsOfBlock = (block) => (block.tickets ?? block.rows ?? []).map((ticket) => ticket?.id ?? ticket);

export function laneReading({
  plan,
  claims,
  queue,
  host,
  runtime = STATE,
  now = Date.now(),
  parkedFor = (id) => readParked(checkoutOfRuntime(runtime), id),
  limitOf = (id) => laneTicketLimit(checkoutOfRuntime(runtime), id),
}) {
  const context = {
    limitOf,
    parkedFor,
    runtime,
    host,
    claims,
    queue,
    now,
  };
  const runners = liveRunners(runtime);
  reapRemoved({ runtime, runners, claims, queue, host, parkedFor });
  const runnerOf = (id) => runners.find((entry) => entry.id === id) ?? null;
  const blocks = plan.blocks.map((plannedBlock) => {
    const { name: block, about } = plannedBlock;
    const ids = new Set(ticketsOfBlock(plannedBlock));
    const workers = claims
      .filter((claim) => ids.has(claim.id) && claim.lane?.includes('/'))
      .map((claim) => ({
        lane: claim.lane,
        machine: hostOfLane(claim.lane),
        worker: claim.lane.slice(claim.lane.lastIndexOf('/') + 1),
        ticket: claim.id,
        branch: claim.branch,
      }));
    return { block, about, workers };
  });
  const homes = new Map();
  for (const one of blocks) {
    for (const worker of one.workers) {
      if (worker.machine === host && isPoolLaneId(worker.worker) && !homes.has(worker.worker)) homes.set(worker.worker, one.block);
    }
  }
  const lanes = [...homes.keys()].map((id) => laneOf(id, { kind: 'pool', what: id, runner: runnerOf(id) }, context));
  for (const runner of runners.filter((entry) => !homes.has(entry.id))) {
    lanes.push(laneOf(runner.id, { kind: runner.kind, what: runner.what, runner }, context));
  }
  for (const { lane: id } of listAssignments(runtime)) {
    if (lanes.some((one) => one.id === id)) continue;
    lanes.push(laneOf(id, { kind: 'pool', what: id, runner: null }, context));
  }
  const files = existsSync(runtime) ? readdirSync(runtime) : [];
  for (const id of files.map((one) => laneOfFile(one, 'session')).filter(Boolean)) {
    if (homes.has(id) || runnerOf(id)) continue;
    const ended = laneOf(id, { kind: 'ended', runner: null }, context);
    if (ended.session?.paneAlive) lanes.push(ended);
  }
  for (const id of files.map((one) => laneOfFile(one, 'reopen')).filter((one) => one?.startsWith('ticket-'))) {
    if (homes.has(id) || runnerOf(id) || lanes.some((one) => one.id === id)) continue;
    const record = readLaneFile(runtime, id, 'reopen');
    lanes.push(laneOf(id, { kind: 'ticket', what: record?.ticket ?? id.replace(/^ticket-/, ''), runner: null }, context));
  }
  // A lane of one ticket whose runner ended with an error code (no-mark, failed) and still holds its claim here, so
  // status and the board name its ticket and its reason until the next start.
  for (const id of files.map((one) => laneOfFile(one, 'lane-ended')).filter((one) => one?.startsWith('ticket-'))) {
    if (homes.has(id) || runnerOf(id) || lanes.some((one) => one.id === id)) continue;
    if (!readLaneFile(runtime, id, 'lane-ended')?.code) continue;
    const claim = claims.find((one) => one.lane === `${host}/${id}`);
    if (claim) lanes.push(laneOf(id, { kind: 'ticket', what: claim.id, runner: null }, context));
  }
  const pools = listPools(runtime).map(({ name, pool }) => ({ name, items: pool.items }));
  return { host, blocks, lanes, pools };
}

function sessionCell(session) {
  const age = session.lastWrite
    ? `${duration(session.minutes)} ago${session.byAgent ? ' (an agent)' : ''}`
    : `none, started ${duration(session.minutes)} ago`;
  const where = labelOfPane(session.pane, session.window);
  const { activity } = session;
  let state = null;
  let look = null;
  if (session.asks) {
    state = session.limit ? 'WAITS FOR AN ANSWER, while the account waits out its usage limit' : 'WAITS FOR AN ANSWER';
    if (!session.limit) look = `a dialog is open in ${where}, last write ${age}; only a person answers it`;
  } else if (session.resting) {
    state = 'resting for the landing of a parked ticket';
  } else if (session.paused) {
    state = 'paused';
  } else if (session.limit) {
    state = 'waits out the usage limit';
  } else if (activity.urgent) {
    state = activity.word.toUpperCase();
    look = `${activity.why}; it runs in ${where}`;
  } else {
    state = activity.word;
  }
  return { ticket: session.ticket, cell: `${age} -- ${state}`, look: look && `${state} -- ${look}` };
}

function addressesStatus(tickets) {
  const lines = [];
  for (const id of tickets) {
    const home = findWorktree(MAIN, { id });
    const found = home ? addressesOfWorktree(home.path) : null;
    if (found) lines.push(`  ${id} (slot ${found.slot}, ${found.running === null ? 'unknown' : found.running ? 'up' : 'down'}): ${describeAddresses(found.addresses)}`);
  }
  if (!lines.length) return;
  say('');
  say('tickets in work -- sandboxes:');
  for (const line of lines) say(line);
}

function mainPullStatus() {
  const blocked = blockingPull(MAIN);
  if (!blocked) return;
  say('');
  say(`Main checkout: ${blocked.line} (since ${localTime(blocked.at)}) -- nothing is removed; move or remove the named file(s) by hand and it follows the base branch at the next landing`);
}

function flowCodeState() {
  const ref = baseRef(MAIN);
  const base = stampAt(MAIN, ref);
  if (emptyStamp(base)) return { base, behind: [], lines: [] };
  const records = readCodeRecords(MAIN);
  return { base, behind: flowCodeBehind(records, base), lines: flowCodeLines(records, base, ref) };
}

function flowCodeStatus() {
  const { lines } = flowCodeState();
  if (!lines.length) return;
  say('');
  for (const line of lines) say(line);
}

function orphansStatus(onBase) {
  const orphans = orphanedWorktrees(MAIN);
  if (orphans === null) {
    say('');
    say('leftovers -- folders git no longer knows as worktrees: not read; git cannot list the worktrees');
    return;
  }
  if (!orphans.length) return;
  const ids = new Map([...onBase.keys()].map((id) => [id.toLowerCase(), id]));
  const ticketOf = (orphan) => {
    const id = ids.get(orphan.ticket);
    return id ? `${id}, ${onBase.get(id)?.status ?? 'no status'}` : orphan.ticket;
  };
  say('');
  say('leftovers -- folders git no longer knows as worktrees; `worker.mjs sweep` removes those of finished tickets, `' + hookText('teardown', { args: ['<ID>'] }) + '` one of them:');
  const now = Date.now();
  for (const orphan of orphans) {
    const age = orphan.modified === null ? 'age unknown' : `unchanged for ${duration(Math.max(0, Math.round((now - orphan.modified) / 60000)))}`;
    say(`  ${orphan.path}${orphan.ticket ? ` (${ticketOf(orphan)})` : ''}: ${describeBytes(folderBytes(orphan.path))}, ${age}`);
  }
}

function inboxList(onBase) {
  return listInboxes(STATE, { lanes: machineLanes(), statusOf: statusReader(onBase) });
}

function inboxesStatus(onBase) {
  say('');
  for (const line of inboxStatusLines(inboxList(onBase))) say(line);
}

function originBranches() {
  const result = git(['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin'], { quiet: true });
  if (result.status !== 0) fail(`the branches of origin could not be read, so nothing is swept:\n${result.stderr ?? ''}`);
  return (result.stdout ?? '')
    .split('\n')
    .map((line) => line.trim().replace(/^origin\//, ''))
    .filter((name) => name && name !== 'HEAD');
}

function sweep(argv = []) {
  requireMainCheckout();
  if (argv.includes('--inboxes')) {
    if (!sweepInboxFiles()) process.exit(1);
    return;
  }
  const fetched = fetchOrigin(MAIN);
  sweepInboxFiles();
  if (fetched) fail(`git fetch --prune origin failed (${fetched.split('\n')[0]}) -- which branch is gone from origin cannot be told, so nothing is swept.`);
  const orphans = orphanedWorktrees(MAIN);
  if (orphans === null) fail('git cannot list the worktrees, so which folder it no longer knows cannot be told -- nothing is swept.');
  if (!orphans.length) {
    say(`No folder next to ${MAIN} that git no longer knows as a worktree.`);
    return;
  }
  const claims = openClaims({ strict: true, refused: 'nothing is swept' });
  const onBase = ticketsOnBase(MAIN);
  const ids = new Map([...onBase.keys()].map((id) => [id.toLowerCase(), id]));
  const branches = originBranches();
  const instances = registeredInstances(gitPaths(MAIN).commonDir);
  const left = [];
  for (const orphan of orphans) {
    const ticket = orphan.ticket ? (ids.get(orphan.ticket) ?? orphan.ticket) : null;
    const claim = ticket ? claims.find((one) => one.id.toLowerCase() === orphan.ticket) : null;
    const why = sweepVerdict({
      ticket,
      status: ticket ? (onBase.get(ticket)?.status ?? null) : null,
      branchOnOrigin: orphan.ticket ? (branches.find((name) => branchCarries(name, orphan.ticket)) ?? null) : null,
      claimed: claim ? claim.lane || true : null,
      running: ticket ? sessionsOfTicket(ticket).length > 0 : false,
      registered: instances.some((one) => comparablePath(canonical(one.root)) === comparablePath(canonical(orphan.path))),
    });
    if (why) {
      say(`kept ${orphan.path}: ${why}`);
      continue;
    }
    const bytes = folderBytes(orphan.path);
    const result = removeLeftover(MAIN, orphan.path);
    if (result.removed) say(`removed ${orphan.path} (${ticket}, ${describeBytes(bytes)})`);
    else left.push(result.refusal ? `${orphan.path}: ${result.refusal}` : leftoverLine(orphan.path, result.failed));
    if (result.removed && ticket && TICKET_ID.test(ticket) && !findWorktree(MAIN, { id: ticket })) {
      const tmp = shortTempGone(ticket);
      if (tmp.removed) say(`removed ${tmp.removed}, the TMPDIR of ${ticket}`);
      if (tmp.left) left.push(tmp.left);
    }
  }
  if (left.length) {
    for (const line of left) process.stderr.write(`left: ${line}\n`);
    process.exit(1);
  }
}

function sessionsStatus(readings) {
  if (!readings.length) return;
  const looks = readings.filter((reading) => reading.look);
  say('');
  if (!looks.length) {
    say(`sessions: none needs a person -- each wrote within ${QUIET_MINUTES} min, or waits for a reason its row names`);
    return;
  }
  say(`sessions that need a person -- a question open, or nothing written for ${QUIET_MINUTES} min or more:`);
  for (const reading of looks) say(`  ${reading.ticket} (${reading.label}): ${reading.look}`);
}

function status(wanted, argv) {
  const ctx = context();
  const claims = openClaims();
  runningLanes();
  const reading = laneReading({ plan: ctx.plan, claims, queue: queueEntries(), host: ctx.host });
  const list = wanted ? [blockOf(ctx, wanted)] : ctx.blocks;
  const shown = reading.blocks.filter((one) => list.some((chosen) => chosen.block === one.block));
  const shownLanes = wanted ? reading.lanes.filter((lane) => lane.block === list[0].block) : reading.lanes;
  const onBase = ticketsOnBase(MAIN);
  const claimed = new Set(claims.map((claim) => claim.id));
  const finishedOf = (block) => {
    const rows = ctx.plan.blocks.find((one) => one.name === block)?.rows ?? [];
    const ids = rows.map((row) => row.id);
    return sectionFinished(ids, { statusOf: (id) => onBase.get(id)?.status, claimed }).finished;
  };
  const loads = measureLoads(MAIN, {
    warning: loadWarning(ctx.host),
    sessions: reading.lanes
      .filter((lane) => lane.session?.paneAlive && lane.session.pid && lane.session.ticket)
      .map((lane) => ({ ticket: lane.session.ticket, lane: lane.id, pid: lane.session.pid })),
  });
  const who = claimsOverview(parseClaims(coordinationText(TICKET_CLAIMS_FILE)).filter(isClaim), { host: ctx.host, queue: queueEntries() });
  if (argv.includes('--json')) {
    const { lines: _lines, ...limits } = limitsReport(ctx.host);
    const blocks = shown.map((one) => ({ ...one, finished: finishedOf(one.block) }));
    say(JSON.stringify({ flow: flowVersion(FLOW_ROOT), ...reading, blocks, lanes: shownLanes, claims: who, limits, loads, mainPull: blockingPull(MAIN), flowCode: flowCodeState().behind, ...(wanted ? {} : { inboxes: inboxList(onBase) }) }, null, 2));
    return;
  }
  const laneById = new Map(reading.lanes.map((lane) => [lane.id, lane]));
  const readings = [];
  const cellOf = (lane, label) => {
    if (!lane?.session?.paneAlive) return null;
    const cell = sessionCell(lane.session);
    readings.push({ ...cell, label });
    return cell;
  };
  const parkedLines = (lane) => {
    if (!lane?.parked?.length && !lane?.landing) return [];
    const out = [];
    if (lane.parked?.length) {
      const items = lane.parked.map((one) => {
        const why = one.held ?? one.problem;
        if (one.refused) return `${one.ticket} (${refusedWords(one)})`;
        if (one.position !== null) return `${one.ticket} (number ${one.position}${one.landing ? ', landing' : ''})`;
        return `${one.ticket} (not queued${why ? `: ${why}` : ''})`;
      });
      out.push(`  parked: ${items.join(', ')}`);
    }
    if (lane.landing) {
      const cell = cellOf({ session: lane.landing }, `${lane.id}, landing`);
      out.push(
        cell
          ? `  landing: ${lane.landing.ticket}, last write: ${cell.cell}`
          : `  landing: ${lane.landing.ticket} (${labelOfPane(lane.landing.pane, null)} is gone)`,
      );
    }
    return out;
  };
  say(`machine: ${ctx.host}`);
  say(`flow: ${flowVersionText(flowVersion(FLOW_ROOT))}`);
  const drift = baseDriftLine(resolveBase(MAIN), baseDrift(MAIN));
  if (drift) say(drift);
  const limits = limitsReport(ctx.host);
  if (limits.problem) say(`lanes: ${limits.problem}`);
  else {
    for (const line of limits.lines) say(line);
  }
  say('');
  for (const line of claimsLines(who)) say(line);
  say('');
  say('| Block | About | Worker | Feed | Machine | Runs | Ticket | Last write | Load (CPU · memory) | Finish |');
  say('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const one of shown) {
    for (const worker of one.workers.length ? one.workers : [null]) {
      const local = worker?.machine === ctx.host;
      const lane = local ? laneById.get(worker.worker) : null;
      const held = lane?.marks.paused || lane?.marks.pause ? ', paused' : lane?.marks.stop ? ', stopping' : lane?.marks.reopen ? ', stopped (resume reopens it)' : '';
      const runs = lane ? (lane.runs ? (lane.waits ? `${waitsWords(lane.waits)}${held}` : `yes${held}`) : `no${held}`) : '—';
      const ticket = worker?.ticket ? `${worker.ticket} (${worker.branch})` : '—';
      const stopFile = lane?.marks.finish ? 'yes' : '';
      const wrote = lane ? (cellOf(lane, `${one.block}, ${worker.worker}`)?.cell ?? '—') : '—';
      const load = local && loads.lanes[worker.worker] ? loadText(loads.lanes[worker.worker]) : '—';
      const feed = lane?.feed ? `${lane.feed.kind} ${lane.feed.label}` : '—';
      say(
        `| ${one.block} | ${one.about} | ${worker ? laneHeading(worker.worker, lane?.displayName) : 'free'} | ${feed} | ${worker?.machine ?? '—'} | ${runs} | ${ticket} | ${wrote} | ${load} | ${stopFile} |`,
      );
    }
  }
  const parkedBlock = shownLanes
    .map((lane) => ({ lane, lines: parkedLines(lane) }))
    .filter(({ lines }) => lines.length);
  if (parkedBlock.length) {
    say('');
    for (const { lane, lines } of parkedBlock) {
      say(`${lane.block ?? lane.what ?? lane.id} (${lane.id}):`);
      for (const line of lines) say(line);
    }
  }
  const others = wanted ? [] : reading.lanes;
  const ended = others.filter((lane) => lane.kind === 'ended').map((lane) => ({ lane, cell: cellOf(lane, lane.id) }));
  for (const [heading, group] of [
    ['Single tickets:', others.filter((lane) => lane.kind === 'ticket')],
    ['Lanes of the pools:', others.filter((lane) => lane.kind === 'pool')],
  ]) {
    if (!group.length) continue;
    say('');
    say(heading);
    for (const lane of group) {
      const cell = cellOf(lane, lane.id);
      const stops = lane.marks.finish ? ', finishes after its ticket' : lane.marks.stop ? ', stopping' : '';
      const load = loads.lanes[lane.id] ? `, load: ${loadText(loads.lanes[lane.id])}` : '';
      const waits = lane.waits ? `, ${waitsWords(lane.waits)}` : '';
      say(`  ${laneHeading(lane.what, lane.displayName)} (${lane.id}${lane.runs ? `, pid ${lane.pid}` : ', no runner'})${lane.marks.reopen ? ', stopped (resume reopens it)' : ''}${waits}${stops}${cell ? `, last write: ${cell.cell}` : ''}${load}`);
      const end = endedLine(lane);
      if (end) say(`    ${end}`);
    }
  }
  const fed = shownLanes.filter((lane) => lane.feed);
  if (fed.length) {
    say('');
    say('Lanes -- feed, and each ticket with its state:');
    for (const lane of fed) {
      const holds = lane.limit ? `, holds ${lane.tickets.length} of ${lane.limit.limit} tickets (${limitSource(lane.limit)})` : '';
      say(`  ${laneHeading(lane.id, lane.displayName)}: feed ${lane.feed.kind} ${lane.feed.label}${lane.runs ? `, pid ${lane.pid}` : ', no runner'}${holds}`);
      if (lane.start) say(`    ${startWords(lane.start)}`);
      if (lane.removing) say(`    being removed${lane.removing.at ? ` since ${localTime(lane.removing.at)}` : ''}: it ends after its last landing, then its files go`);
      for (const ticket of lane.tickets) say(`    ${ticket.id}: ${ticket.state}`);
      if (lane.resumePending) say(`    ${lane.resumePending.ticket}: RESUME not delivered (${lane.resumePending.why}) -- tell it by hand`);
    }
  }
  if (ended.length) {
    say('');
    say('Sessions whose lane has ended -- the pane still runs:');
    for (const { lane, cell } of ended) say(`  ${cell.ticket} (${lane.id}), last write: ${cell.cell}`);
  }
  addressesStatus(shown.flatMap((one) => one.workers.map((worker) => worker.ticket)).filter(Boolean));
  if (!wanted) orphansStatus(onBase);
  if (!wanted) inboxesStatus(onBase);
  if (!wanted) mainPullStatus();
  if (!wanted) flowCodeStatus();
  sessionsStatus(readings);
  say('');
  const queue = run(process.execPath, [flowScript('lanes/merge-slot.mjs'), 'status'], { quiet: true });
  say(`merge queue: ${(queue.stdout ?? '').trim() || (queue.stderr ?? '').trim()}`);
  reservedStatus();
  say(`gate: ${gateText(loads.gates)}`);
  usageStatus(claims);
}

function reservedStatus() {
  try {
    const text = readCoordination(MAIN, { strict: false }).files[RESERVED_FILE];
    for (const stray of strayReservations(MAIN, text)) {
      say(`${stray.text} -- ${flowCommand('lanes/worker.mjs')} reserved drop ${stray.id} drops it`);
    }
  } catch {}
}

function reservedCommand(args) {
  const [verb, id, ...extra] = args;
  if (verb === undefined) {
    const entries = parseReserved(readCoordination(MAIN, { strict: false }).files[RESERVED_FILE]);
    const named = entries.filter((entry) => entry.id && !isDropMark(entry));
    const onBase = ticketIdsOnBase(MAIN);
    let carried = new Map();
    try {
      carried = branchesCarrying(MAIN, named.map((entry) => entry.id));
    } catch {}
    if (!entries.length) say(`${RESERVED_FILE} holds no entry.`);
    for (const entry of entries) {
      if (!entry.id) say(`${entry.raw}  unreadable`);
      else if (isDropMark(entry)) say(`${entry.id}  dropped ${entry.at}  keeps the number spent`);
      else {
        const branches = carried.get(entry.id) ?? [];
        const state = onBase?.has(entry.id) ? 'on the base branch of origin, goes at the next release or sweep' : branches.length ? `ticket on origin/${branches[0]}` : 'no ticket on origin';
        say(`${entry.id}  ${entry.lane}  ${entry.at}  ${state}`);
      }
    }
    return;
  }
  if (verb !== 'drop' || !id || extra.length || !TICKET_ID.test(id)) {
    fail(`usage: ${flowCommand('lanes/worker.mjs')} reserved [drop <ID>]`, 2);
  }
  const machine = (envOf('TICKET_HOST') || hostname()).replace(/\s+/g, '-');
  const result = dropReservation(MAIN, id, { machine });
  if (result.status === 'refused') fail(result.reason);
  say(
    result.status === 'marked'
      ? `dropped ${id}: its entry is now a "(dropped)" mark, the number stays spent until a higher one is reserved${result.planned ? '; its pending entry left the plan' : ''}.`
      : `dropped ${id}${result.planned ? '; its pending entry left the plan' : ''}.`,
  );
}

function waitingLanes() {
  if (!existsSync(STATE)) return [];
  return readdirSync(STATE)
    .map((name) => laneOfFile(name, 'wait'))
    .filter(Boolean)
    .map((id) => {
      const wait = readLaneFile(STATE, id, 'wait');
      return wait && { id, ...wait };
    })
    .filter((wait) => wait && runningLane(wait.id));
}

function currentReading(store, now = Date.now(), { probing = true } = {}) {
  const records = readRecords(store, now);
  const fresh = freshReading(records, now);
  if (fresh) return { reading: fresh, records };
  if (!probing) return { reading: latestReading(records), records, error: 'no fresh reading' };
  const probed = probe('haiku');
  if (probed.reading) {
    try {
      record(store, probed.reading);
    } catch {
      return { reading: probed.reading, records, limit: probed.limit, probed: true };
    }
    return { reading: probed.reading, records: readRecords(store), limit: probed.limit, probed: true };
  }
  return { reading: latestReading(records), records, limit: probed.limit, error: probed.error, probed: true };
}

function coordinationNow() {
  try {
    const { files } = readCoordination(MAIN, { strict: false });
    let running = null;
    try {
      running = parseRunning(files[RUNNING_LANES_FILE]);
    } catch {
      running = null;
    }
    return { entries: parseUsage(files[USAGE_FILE]), running };
  } catch {
    return { entries: [], running: null };
  }
}

function everyAccount(claims, loggedIn, now, { entries, running }) {
  const host = machineHost(null);
  return accountSummaries({
    state: STATE,
    entries,
    loggedIn: loggedIn?.id ? loggedIn : null,
    now,
    lineOf: ({ id, kind }) => weekLineOf(MAIN, id === loggedIn?.id ? loggedIn : accountOfKind(kind)).line,
    claimsOf: (accountId) => {
      const others = spentFrom(entries, { host, now });
      const local = spentLocally({ state: STATE, now });
      const split = claimsOfAccount({ main: MAIN, claims, accountId, host, now, entries: running, local: accountId === loggedIn?.id });
      return split.counted.map((claim) => ({
        id: claim.id,
        estimate: ticketFields(MAIN, claim).estimate,
        spent: local(claim.id) + (others.get(claim.id) ?? 0),
      }));
    },
  });
}

function usageFacts(claims, now = Date.now(), options = {}) {
  const account = readAccount();
  const shared = coordinationNow();
  const { entries: usageLines, running } = shared;
  if (account?.unreadable || !account) return { account, now, accounts: everyAccount(claims, null, now, shared) };
  const store = usageStore(STATE, account);
  const host = machineHost(null);
  const { reading, limit, error, probed = false } = currentReading(store, now, options);
  const plan = SUBSCRIPTIONS[account.kind];
  const { total, source: totalSource } = weekTotal(store, account, usageLines);
  const others = spentFrom(usageLines, { host, now });
  const local = spentLocally({ state: STATE, now });
  const session = readFlowSession(MAIN);
  const detail = (claim) => {
    const fields = ticketFields(MAIN, claim);
    return {
      ...claim,
      branch: claim.branch.replace(/^origin\//, ''),
      size: (fields.estimate !== null ? bandOf(fields.estimate) : fields.effort) ?? '—',
      estimate: fields.estimate,
      mode: sessionLevelOf(fields, session).effort ?? 'not passed',
      spent: local(claim.id) + (others.get(claim.id) ?? 0),
    };
  };
  const split = claimsOfAccount({ main: MAIN, claims, accountId: account.id, host, now, entries: running });
  const sized = split.counted.map(detail);
  const setAside = [
    ...split.other.map((claim) => ({ ...detail(claim), why: 'other account' })),
    ...split.unattributed.map((claim) => ({ ...detail(claim), why: 'not attributable' })),
  ];
  const weekLine = weekLineOf(MAIN, account);
  const checkOf = (list) =>
    claimCheck({
      reading,
      total,
      reserve: plan.reserve,
      weekLine: weekLine.line,
      lineFrom: lineFromOf(weekLine),
      claims: list.map(({ id, estimate, spent }) => ({ id, estimate, spent })),
      own: null,
      now,
    });
  const check = reading ? checkOf(sized) : null;
  const unsure = setAside.filter((claim) => claim.why === 'not attributable');
  const worst = check && unsure.length ? checkOf([...sized, ...unsure]) : null;
  return { account, reading, limit, error, probed, plan, weekLine, total, totalSource, sized, setAside, check, worst, waits: waitingLanes(), now, accounts: everyAccount(claims, account, now, shared) };
}

export function usageReport(claims, now = Date.now(), options = {}) {
  return reportOf(usageFacts(claims, now, options));
}

export function reportOf({ account, reading, limit, error, probed, plan, weekLine, total, totalSource, sized, setAside, check, worst, waits, now, accounts = [] }) {
  if (account?.unreadable) return { account: { unreadable: true }, accounts };
  if (!account) return { account: null, accounts };
  const pointsOf = (tokens) => (tokens / total) * WEEK_POINTS;
  const claimOf = (claim) => ({
    id: claim.id,
    size: claim.size,
    lane: claim.lane,
    estimate: claim.estimate,
    spent: claim.spent,
    remaining: claim.estimate == null ? null : Math.max(0, claim.estimate - claim.spent),
    mode: claim.mode,
  });
  return {
    unit: UNIT,
    account: { label: plan.label, kind: account.kind },
    reading: reading ? readingReport(reading, now) : null,
    error: reading ? null : (error ?? 'none yet'),
    limit: limit ? { type: limit.type ?? null, resetsAt: limit.resetsAt ?? null } : null,
    probed,
    reserve: plan.reserve,
    weekLine: weekLine ? { line: weekLine.line, from: weekLine.from, problem: weekLine.problem ?? null } : null,
    total,
    totalSource,
    cut: check ? check.cut : null,
    consumed: check ? check.consumed : null,
    open: check ? check.open : null,
    remainder: check ? check.remainder : null,
    claims: sized.map(claimOf),
    setAside: setAside.map((claim) => ({ ...claimOf(claim), why: claim.why })),
    rule: check
      ? {
          used: check.weekUsed,
          open: pointsOf(check.open),
          sum: check.weekUsed + pointsOf(check.open),
          remainder: pointsOf(check.remainder),
          limit: check.line,
          fiveLimit: check.fiveLimit,
          reserve: check.reserve,
          stop: check.stop,
          worst: worst ? { open: worst.open, remainder: worst.remainder } : null,
        }
      : null,
    waits: waits.map((wait) => ({ id: wait.id, until: wait.until, why: wait.why })),
    accounts,
  };
}

export function accountLines(accounts, now = Date.now()) {
  const lines = ['every account:'];
  if (!accounts.length) lines.push('  none known on this machine');
  for (const one of accounts) {
    const head = `  ${one.id.slice(0, 8)}${one.label ? ` ${one.label}` : ''}${one.loggedIn ? ' (logged in)' : ''}`;
    if (one.unknown) {
      lines.push(`${head}: unknown: ${one.unknown}`);
      continue;
    }
    const age = `read ${Math.max(0, Math.round((now - one.reading.t) / 60e3))} min ago`;
    lines.push(
      `${head}: week total ${tokensText(one.total)} ${UNIT} (${one.totalSource}) × week stop ${percent(one.line)} = ${tokensText(one.cut)} ${UNIT}, consumed ${tokensText(one.consumed)} ${UNIT} (week ${percent(one.reading.week * 100)}, ${age}), open ${tokensText(one.open)} ${UNIT}, remainder ${tokensText(one.remainder)} ${UNIT}`,
    );
  }
  return lines;
}

function usageStatus(claims, facts = usageFacts(claims)) {
  say('');
  if (facts.account?.unreadable) {
    say('usage: ~/.claude.json could not be read -- the account is unknown');
    for (const line of accountLines(facts.accounts ?? [])) say(line);
    return;
  }
  if (!facts.account) {
    say('usage: no claude.ai account is logged in on this machine -- no usage limit to check');
    for (const line of accountLines(facts.accounts ?? [])) say(line);
    return;
  }
  const { reading, limit, error, plan, weekLine, total, totalSource, sized, setAside, check, worst, waits, now } = facts;
  const age = reading
    ? `read ${Math.round((Date.now() - reading.t) / 60e3)} min ago`
    : `no reading (${error ?? 'none yet'})`;
  say(`usage of this machine's Claude account: ${plan.label}, ${age}; every figure in ${UNIT_NOTE}`);
  if (limit) say(`  AT THE USAGE LIMIT (${limit.type ?? 'a window'}) until ${stamp(limit.resetsAt)}`);
  say(`  week total: ${tokensText(total)} ${UNIT} for ${WEEK_POINTS} points (${totalSource}${totalSource === 'default' ? ': the start value of this account' : ''}; set with worker.mjs usage --week-total <${UNIT}>)`);
  if (reading) {
    say(`  week: ${percent(reading.week * 100)} used, resets ${stamp(reading.weekAt)} -- the reserve line is ${weekStopWords(weekLine)}`);
    say(`  consumed: ${tokensText(check.consumed)} ${UNIT} (week ${percent(reading.week * 100)} x total; every machine, watcher and chat on the account)`);
    say(`  five hours: ${fiveHours(reading, now)} -- stops a claim at ${percent(100 - plan.reserve)}, today's line of ${plan.label}`);
  } else {
    say(`  week: not read -- the reserve line is ${weekStopWords(weekLine)}`);
  }
  const text = (claim) => {
    const estimate = claim.estimate == null ? 'no estimate' : `estimate ${tokensText(claim.estimate)} ${UNIT}`;
    const left = claim.estimate == null ? '' : `, remaining ${tokensText(Math.max(0, claim.estimate - claim.spent))} ${UNIT}`;
    return `${claim.id}  ${claim.size}  ${estimate}, spent ${tokensText(claim.spent)} ${UNIT}${left}, mode ${claim.mode}  ${claim.lane}`;
  };
  say(`  open claims of this account:${sized.length ? '' : ' none'}`);
  for (const claim of sized) say(`    ${text(claim)}`);
  if (setAside.length) {
    say('  set aside, not in the claim check:');
    for (const claim of setAside) {
      say(
        `    ${text(claim)}  -- ${
          claim.why === 'other account'
            ? "its host reports another Claude account"
            : 'its host has no beat from the last hour, so its account is unknown'
        }`,
      );
    }
  }
  if (check) {
    say(`  claim check: ${describeUsage(check)}`);
    const stop = describeStop(check);
    if (stop) say(`  STOP: a claim is refused -- ${stop}`);
    if (check.unestimated.length) say(`  without estimate (counted as 0 ${UNIT}): ${check.unestimated.join(', ')}`);
  }
  if (worst) {
    say(
      `  if the claims not attributable are this account's: remainder ${tokensText(worst.remainder)} ${UNIT} instead of ${tokensText(check.remainder)} ${UNIT} -- shown, not counted`,
    );
  }
  say(`  waiting for a reset:${waits.length ? '' : ' no lane'}`);
  for (const wait of waits) say(`    ${wait.id} until ${stamp(wait.until / 1000)}: ${wait.why}`);
  for (const line of accountLines(facts.accounts ?? [])) say(line);
}

function weightNotes() {
  for (const line of catalogNotes(weightCatalog())) say(`  ${line}`);
}

function claimsFromStdin() {
  const wanted = '--claims-stdin needs a JSON array of { id, branch, lane }.';
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(0, 'utf8') || '[]');
  } catch (error) {
    fail(`${wanted} ${error.message}`);
  }
  if (!Array.isArray(parsed)) fail(wanted);
  return parsed
    .filter((claim) => typeof claim?.id === 'string' && claim.id)
    .map((claim) => ({ id: claim.id, branch: String(claim.branch ?? ''), lane: claim.lane ?? '' }));
}

export function parseWeekTotal(text) {
  const match = /^(\d+(?:\.\d+)?)(M?)$/i.exec(String(text ?? '').trim());
  const tokens = match ? Math.round(Number(match[1]) * (match[2] ? 1e6 : 1)) : NaN;
  return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : null;
}

function usageCommand(argv) {
  const of = argv.indexOf('--report-of');
  if (of !== -1) {
    const dir = argv[of + 1];
    if (!dir || dir.startsWith('--')) fail('--report-of needs the path of a checkout, another project\'s too.', 2);
    const other = argv.filter((_, i) => i !== of && i !== of + 1);
    if (other.length) fail(`--report-of takes no other option: ${other.join(' ')} is refused.`, 2);
    const root = checkoutRootOf(resolve(dir));
    if (!root) fail(`--report-of: ${dir} is no git checkout.`);
    const { ref, exists } = reportRefOf(root);
    if (!exists) fail(`--report-of: ${root} has no ${ref} -- the report reads that branch: fetch it there (git -C ${root} fetch origin; a checkout with no origin has no report), or set its base_branch in its ${FLOW_CONFIG_FILE}.`);
    say(`report of ${root}, ${ref}`);
    for (const line of describeReport(landedReport(root))) say(line);
    return;
  }
  const at = argv.indexOf('--week-total');
  if (at !== -1) {
    const tokens = parseWeekTotal(argv[at + 1]);
    if (tokens === null) fail(`--week-total needs a whole number of ${UNIT}, or millions with M (404M).`);
    const account = readAccount();
    if (!account || account.unreadable) fail('--week-total: no Claude account is readable on this machine.');
    setWeekTotal(usageStore(STATE, account), tokens);
    say(`week total of the account ${account.id}: ${tokensText(tokens)} ${UNIT} (stated)`);
  }
  const claims = argv.includes('--claims-stdin') ? claimsFromStdin() : openClaims();
  const facts = usageFacts(claims, Date.now(), { probing: !argv.includes('--no-probe') });
  if (argv.includes('--json')) {
    say(JSON.stringify(reportOf(facts)));
    return;
  }
  usageStatus(claims, facts);
  if (!argv.includes('--claims-stdin')) {
    say('');
    say('report');
    for (const line of describeReport(landedReport(MAIN))) say(line);
  }
  weightNotes();
}

function lane(wanted) {
  if (!wanted) fail('lane needs a block.');
  const ctx = context();
  const block = blockOf(ctx, wanted);
  const ids = [...blockLaneIds(ctx, block).keys()];
  if (!ids.length) fail(`no lane works the block ${block.block}: a pool that names it, in a lane's list (worker.mjs assign), gives it one.`);
  for (const id of ids) say(id);
}

async function main(argv) {
  migrateFlowState();
  Object.assign(process.env, COMPILE_CACHE_OFF);
  const [command, ...rest] = argv;
  const positional = rest.filter((arg, i) => !arg.startsWith('--') && rest[i - 1] !== '--model');
  const wanted = positional.join(' ').trim() || null;
  switch (command) {
    case 'start':
      return start(positional, rest);
    case 'pool':
      return poolCommand(rest);
    case 'assign':
      return assignCommand(rest);
    case 'name':
      return nameCommand(rest);
    case 'beat':
      if (rest.includes('--log')) sink = join(STATE, 'beat.log');
      return beat();
    case 'pause':
      return pause(wanted);
    case 'resume':
      return resume(wanted, rest);
    case 'stopped':
      return stopped();
    case 'stop':
      return stop(wanted);
    case 'finish':
      return finish(wanted);
    case 'abort':
      return abort(wanted, rest);
    case 'remove':
      return removeLaneVerb(wanted, rest);
    case 'status':
      return status(wanted, rest);
    case 'reserved':
      return reservedCommand(rest.filter((arg) => arg !== '--'));
    case 'sweep':
      return sweep(rest);
    case 'lane':
      return lane(wanted);
    case 'usage':
      return usageCommand(rest);
    case 'ticket-start':
      return ticketStartCommand(wanted, rest);
    case 'ticket-pause':
      return ticketPauseCommand(wanted);
    case 'ticket-resume':
      return ticketResumeCommand(wanted, rest);
    case 'ticket-stop':
      return ticketStopCommand(wanted);
    case 'ticket-finish':
      return ticketFinishCommand(wanted);
    case 'ticket-abort':
      return ticketAbortCommand(wanted, rest);
    case 'ticket-takeover':
      return ticketTakeoverCommand(wanted, rest);
    case 'ticket-tell':
      {
        const { inbox, words } = tellArguments(rest);
        return ticketTellCommand(words[0], words.slice(1), inbox);
      }
    case 'tell':
      return tellCommand(rest);
    default:
      fail(`${command ? `"${command}" is no command of worker.mjs. ` : ''}${USAGE}`, 2);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2).filter((arg) => arg !== '--')).catch((error) => fail(String(error.message ?? error).trim()));
}
