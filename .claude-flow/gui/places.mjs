// managed by the flow -- an update replaces this file
import { join } from 'node:path';
import { FILES } from '../scripts/lib/names.mjs';

import { BOARD_FOLDER, SCRIPTS_FOLDER } from '../scripts/lib/flow-folder.mjs';
import { ticketsDirOf } from '../scripts/lib/read-tickets.mjs';
import { FLOW_ROOT, flowPath, startRoot } from '../scripts/lib/roots.mjs';

export const BOARD = join(FLOW_ROOT, BOARD_FOLDER);
export const ROOT = startRoot();
export const PAGE = join(BOARD, 'page');
export const OWN_REFS = 'refs/flow-board';

export const GATE_COUNT = FILES.gateCount;
export const PROCESSES = '/proc';
export { runtimeOf } from '../scripts/lib/runtime.mjs';
export const runMetaPath = (run) => run.replace(/\.jsonl$/, '.meta.json');
export const transcriptLinksOf = (root) => ticketsDirOf(root);
export { boardLaneOf, boardWorktreeOf } from '../scripts/lib/board-place.mjs';
export const boardHoldPath = (runtime) => join(runtime, 'board-hold.json');
export const BOARD_BRANCH_PREFIX = 'board/edits-';
export const PLAN_EDIT_SCRIPT = flowPath(`${SCRIPTS_FOLDER}/tickets/plan-edit.mjs`);
export const CHECK_TICKETS_SCRIPT = flowPath(`${SCRIPTS_FOLDER}/tickets/check-tickets.mjs`);
export const MERGE_SLOT_SCRIPT = flowPath(`${SCRIPTS_FOLDER}/lanes/merge-slot.mjs`);
export const WORK_SCRIPT = flowPath(`${BOARD_FOLDER}/work-act.mjs`);
export const RUN_WRAPPER_SCRIPT = flowPath(`${BOARD_FOLDER}/run-wrapper.mjs`);
export const REBASE_SCRIPT = flowPath(`${SCRIPTS_FOLDER}/gate/rebase.mjs`);
export const WORKER_SCRIPT = flowPath(`${SCRIPTS_FOLDER}/lanes/worker.mjs`);
export const TICKET_START_SCRIPT = flowPath(`${SCRIPTS_FOLDER}/lanes/ticket-start.mjs`);
export const boardRecordPath = (runtime) => join(runtime, 'board.json');
export const boardLogPath = (runtime) => join(runtime, 'board.log');
export const boardLockPath = (runtime) => join(runtime, 'board.lock');
export const actionsDirOf = (runtime) => join(runtime, 'board-actions');

export {
  COORDINATION_BRANCH,
  NO_TICKET,
  QUEUE_FILE,
  RESERVED_FILE,
  TICKET_CLAIMS_FILE,
  branchGone,
  claimState,
  filesAt,
  isClaim,
  parseClaims,
  parseQueue,
  parseReserved,
  runGit,
} from '../scripts/lanes/coordination.mjs';
export { LOG_NAME } from '../scripts/lanes/session.mjs';
export { sessionRuns } from '../scripts/lanes/usage.mjs';
export { dropDeadPidFiles, inboxNote, inboxOf, laneReading, machineHost } from '../scripts/lanes/worker.mjs';
export { bandOf, parseEstimate } from '../scripts/lib/board-vocabulary.mjs';
export { OPEN_STATUSES, PLAN_FILE, isArchive, parsePlanFile } from '../scripts/lib/plan-file.mjs';
export {
  ASSETS_FOLDER,
  EFFORT_VALUES,
  ID_PATTERN,
  LOGS_FOLDER,
  PRIO_VALUES,
  SCOPES,
  SCOPE_PATTERN,
  STATUS_VALUES,
  TASK_PREFIX,
  TICKETS_PATH,
  TYPE_VALUES,
  isTicketPath,
  readFrontmatter,
  scopeOf,
  ticketPathOf,
} from '../scripts/lib/read-tickets.mjs';
export { readProofs } from '../scripts/gate/gate-proof.mjs';
export { MAIN_SLOT, comparablePath, registeredInstances, worktreeName } from '../scripts/lib/slots.mjs';
export { sandboxName, sandboxPortsAsync } from '../scripts/lib/sandbox.mjs';
