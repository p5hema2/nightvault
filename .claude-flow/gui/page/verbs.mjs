// managed by the flow -- an update replaces this file
import { workRowOf } from './work.mjs';
import { OFFER_WORDS, baseName, folderName, LIMITS_FILE_WORDS, laneLabel, limitsReason, ordinal, statusWord } from './words.mjs';

export const LOCK_MIN_SECONDS = 300;
export const LISTED = /^[0-9a-f]{12}-[0-9a-f]{12}$/;
const WORKER_LANE = /^(?:lane-[1-9]\d*|ticket-[a-z][a-z]+-[1-9]\d*)$/;
const FEED_LANE = /^lane-[1-9]\d*$/;
export const TICKET_ID = /^[A-Z][A-Za-z]+-[1-9]\d*$/;
const PREFIX_SHAPE = /^[A-Z][A-Za-z]+$/;
const ANY_PREFIX = '[A-Z][A-Za-z]+';
const shapeOf = (prefix) => {
  const word = String(prefix ?? '');
  return PREFIX_SHAPE.test(word) ? word : null;
};
const ID_PATTERNS = new Map();
const LINK_PATTERNS = new Map();
export function ticketIdPatternOf(prefix) {
  const word = shapeOf(prefix);
  if (word === null) return TICKET_ID;
  if (!ID_PATTERNS.has(word)) ID_PATTERNS.set(word, new RegExp(`^${word}-[1-9]\\d*$`));
  return ID_PATTERNS.get(word);
}
export function ticketLinkPatternOf(prefix) {
  const word = shapeOf(prefix) ?? ANY_PREFIX;
  if (!LINK_PATTERNS.has(word)) LINK_PATTERNS.set(word, new RegExp(`(?:^|\\/)(${word}-[1-9]\\d*)\\.md(?:#.*)?$`));
  return LINK_PATTERNS.get(word);
}
const PROJECT = /^[a-z0-9][a-z0-9_-]*$/;
export const WORK_VERBS = ['work-remove', 'folder-remove', 'instance-stop', 'instance-remove'];

export const ticketLane = (id) => `ticket-${String(id).toLowerCase()}`;
const hostOf = (lane) => (typeof lane === 'string' && lane.includes('/') ? lane.slice(0, lane.lastIndexOf('/')) : null);
const laneIdOf = (lane) => (typeof lane === 'string' ? lane.slice(lane.lastIndexOf('/') + 1) : null);
const branchOf = (ref) => String(ref ?? '').replace(/^origin\//, '');

const ok = { ok: true };
const no = (why) => ({ ok: false, why });

const TICKET_VERBS = [
  'ticket-takeover',
  'ticket-start',
  'ticket-pause',
  'ticket-resume',
  'ticket-stop',
  'ticket-finish',
  'ticket-abort',
  'ticket-release',
  'ticket-tell',
  'ticket-needs-input',
  'ticket-uat',
];

export const WALKS = { 'ticket-needs-input': 'needs-input', 'ticket-uat': 'uat', 'section-needs-input': 'needs-input', 'section-uat': 'uat' };
const quoted = (arg) => (/^[\w@%+=:,./#-]+$/.test(arg) ? arg : `'${String(arg).replace(/'/g, `'\\''`)}'`);
const walkName = (t, walk) => `${t.ticket ?? t.section} ${walk}`;
export const walkWindowOf = (verb, target) => (Object.hasOwn(WALKS, verb) ? walkName(target, WALKS[verb]) : null);
export function rivalWalksOf(state, verb, target) {
  const walk = WALKS[verb];
  if (!walk) return [];
  if (verb.startsWith('section-')) {
    const section = (state?.plan ?? []).find((one) => one.id === target.section);
    return (section?.tickets ?? []).filter((row) => row.status === walk).map((row) => walkName({ ticket: row.id }, walk));
  }
  const section = sectionOfTicket(state, target.ticket);
  return section ? [walkName({ section: section.id }, walk)] : [];
}
const walkArgv = (walk) => (t) => [
  'new-window',
  '-d',
  '-P',
  '-F',
  'opened the window #{window_name} (#{pane_id})',
  '-n',
  walkName(t, walk).replaceAll('#', '##'),
  '-c',
  t.root ?? '<the main checkout>',
  'env',
  '-u',
  'FLOW_LANE',
  'node',
  '.claude-flow/scripts/lanes/walk.mjs',
  'run',
  walk,
  (t.ticket ?? t.section).replace(/;$/, '\\;'),
  '--session',
  t.session ?? '<its session id>',
  '--name',
  walkName(t, walk),
];

export const SLOTS = ['takeover', 'start', 'pause', 'resume', 'stop', 'finish', 'abort', 'release', 'tell', 'needs-input', 'uat'];
export const LANE_SLOTS = ['start', 'pause', 'resume', 'stop', 'finish', 'remove'];
export const slotOf = (verb) =>
  verb.startsWith('lane-') ? LANE_SLOTS.indexOf(verb.slice('lane-'.length)) : SLOTS.indexOf(verb.replace(/^(?:section|ticket)-/, ''));

export const TIPS = {
  'lane-start': {
    icon: 'play_arrow',
    name: 'Start',
    what: 'Starts the lane. At each claim it walks its list of pools in order, each pool in its written order, and stops when no pool of its list offers a ticket. A lane with no pool does not start. It is refused when the start would pass the lane limit or, for a lane that holds no work, when the week is at the reserve line: a lane keeps its limits.',
  },
  'lane-pause': {
    icon: 'pause',
    name: 'Pause',
    what: 'Freezes every ticket the lane holds now, its landing and parked tickets included: running commands stop and its sandbox goes down at once, with no commit. Sessions, worktrees, branches and claims stay; Resume carries them on.',
  },
  'lane-resume': {
    icon: 'resume',
    name: 'Resume',
    what: "Carries every frozen session of the lane on and queues its parked tickets again; after a Stop it reopens each ticket's session where it stopped. On a finishing lane it cancels the finish. It is refused when the resume would pass the lane limit.",
  },
  'lane-stop': {
    icon: 'stop',
    name: 'Stop',
    what: 'Stops every ticket the lane holds now: each session commits once and ends; the tickets keep claim, branch and worktree. Resume carries them on. A paused lane is refused.',
  },
  'lane-finish': {
    icon: 'flag',
    name: 'Finish',
    what: 'Lands every ticket the lane holds, takes nothing new and ends after its last landing. A paused lane is refused; Resume cancels the finish.',
  },
  'lane-remove': {
    icon: 'delete_forever',
    name: 'Remove',
    what: 'Removes the lane: at once when it runs nothing and holds no ticket (its pools stay, + Lane can reuse the number). While it holds tickets it asks first: a running lane finishes them and goes after its last landing; a paused or stopped lane offers to resume or abort them.',
  },
  'lane-remove-resume': {
    icon: 'delete_forever',
    name: 'Resume the tickets, then remove',
    what: 'Carries every paused or stopped ticket of the lane on, sets the lane to finish and shows it as being removed; it goes after its last landing.',
  },
  'lane-remove-abort-yes': {
    icon: 'delete_forever',
    name: 'Abort the tickets and remove at once',
    what: 'Throws every ticket of the lane away as Abort does (the session ends; worktree, sandbox, branch and claim go), then removes the lane at once.',
  },
  'section-pause': {
    icon: 'pause',
    name: 'Pause',
    what: "Freezes every ticket of the block's lane now, its landing and parked tickets included: running commands stop and its sandbox goes down at once, with no commit. Sessions, worktrees, branches and claims stay; Resume carries them on.",
  },
  'section-resume': {
    icon: 'resume',
    name: 'Resume',
    what: "Carries every frozen session of the block's lane on and queues its parked tickets again; after a Stop it reopens the ticket's session where it stopped.",
  },
  'section-stop': {
    icon: 'stop',
    name: 'Stop',
    what: "Stops every ticket of the block's lane now: each session commits once and ends; the tickets keep claim, branch and worktree. Resume carries them on. A paused lane is refused.",
  },
  'section-finish': {
    icon: 'flag',
    name: 'Finish',
    what: "Lands every ticket of the block's lane, takes nothing new and ends after its last landing. A paused lane is refused.",
  },
  'section-abort': {
    icon: 'delete_forever',
    name: 'Abort',
    what: 'Asks first: names what would be lost and changes nothing; only “Abort: throw it away” then ends the session and removes the work.',
  },
  'flow-start': {
    icon: 'play_arrow',
    name: 'Start all',
    what: 'Starts the lanes defined on this machine, those with a list and those that hold a claim or a parked ticket, in lane order, each as its own Start would. A lane that runs is skipped; so is one with no pool in its list that holds no work, or whose pools offer no ticket (a lane holding a claim or a parked ticket is started to resume it). It stops at the lane limit without asking and leaves the other lanes off. Nothing keeps running it afterwards: a lane that ends starts no other. It never passes the week reserve: there a lane that holds no work is skipped.',
  },
  'flow-pause': {
    icon: 'pause',
    name: 'Pause all',
    what: "Does every lane's Pause: freezes every lane of this machine now, in lane order, every ticket each holds, its landing and parked tickets included; the sessions stay alive.",
  },
  'flow-stop': {
    icon: 'stop',
    name: 'Stop all',
    what: "Does every lane's Stop: stops every lane of this machine now, in lane order, every ticket each holds, its landing and parked tickets included, each with one commit; the tickets stay in work.",
  },
  'flow-resume': {
    icon: 'resume',
    name: 'Resume all',
    what: "Does every lane's Resume, in lane order: paused and stopped lanes carry on with their tickets, and a lane that only finishes gets its finish cancelled. It stops at the lane limit; the later lanes stay paused or stopped. At the week reserve line a finish is not cancelled.",
  },
  'flow-finish': {
    icon: 'flag',
    name: 'Finish all',
    what: "Does every lane's Finish: lands every ticket each lane of this machine holds, in lane order, parked ones included, then takes nothing new; a lane ends after its last landing. A paused lane is skipped, as its own Finish refuses it; Resume all cancels the finishes.",
  },
  'ticket-takeover': {
    icon: 'person_add',
    name: 'Take over',
    what: 'Asks first: this machine takes it over from the lane that holds it, keeping or dropping its branch.',
  },
  'ticket-start': {
    icon: 'play_arrow',
    name: 'Start alone',
    what: "Builds it now on its own, beside the block's lanes. The row stays in its block; when it is finished it moves behind the block's finished tickets. It asks nothing: past the lane limit, the week's or five hours' reserve line or the fit it starts all the same, each named in a warning.",
  },
  'ticket-pause': { icon: 'pause', name: 'Pause', what: 'Freezes its session now; Resume carries it on.' },
  'ticket-resume': { icon: 'resume', name: 'Resume', what: 'Carries its paused or stopped session on. Past the lane limit it asks first.' },
  'ticket-stop': { icon: 'stop', name: 'Stop', what: 'Its session commits once and ends; the ticket stays in work. A paused session is refused.' },
  'ticket-finish': { icon: 'flag', name: 'Finish', what: 'Lands it, then ends its session. A paused session is refused.' },
  'ticket-abort': { icon: 'delete_forever', name: 'Abort', what: 'Asks first: names what would be lost, then throws the work away.' },
  'ticket-release': { icon: 'person_remove', name: 'Hand back', what: 'Gives its claim back once no session of it runs.' },
  'ticket-tell': {
    icon: 'chat',
    name: 'Tell',
    what: 'Sends one line to its running session; with none running it is left in its inbox for its next session.',
  },
  'ticket-needs-input': {
    icon: 'help',
    name: 'Answer',
    what: "Opens a session in a worktree of its own that walks you through the ticket's open questions and lands your answers; the ticket then goes back to its open status.",
  },
  'ticket-uat': {
    icon: 'fact_check',
    name: 'Walk UAT',
    what: "Opens a session in a worktree of its own that walks you through the ticket's UAT points and records your sign-off: done, or reopened.",
  },
  'section-needs-input': {
    icon: 'help',
    name: 'Answer',
    what: 'Opens one session that walks you through the open questions of every ticket of the block at needs input, one after the other, and lands the answers once.',
  },
  'section-uat': {
    icon: 'fact_check',
    name: 'Walk UAT',
    what: 'Opens one session that walks you through every ticket of the block at UAT: what the tests already cover, then the rest, then one sign-off.',
  },
  'work-remove': {
    icon: 'delete_forever',
    name: 'Remove worktree',
    what: "Removes the worktree with its sandbox and that sandbox's data, and deletes its branch when the base branch holds it. Files git ignores in it are lost. The board checks again that nothing uses it.",
  },
  'folder-remove': {
    icon: 'delete_forever',
    name: 'Remove folder',
    what: 'Deletes this folder, which git no longer knows as a worktree, with everything in it. The board checks again that nothing works in it.',
  },
  'instance-stop': { icon: 'stop', name: 'Stop sandbox', what: 'Stops the sandbox; its data is kept.' },
  'instance-remove': {
    icon: 'delete_forever',
    name: 'Remove sandbox',
    what: 'Removes the sandbox with its data; the worktree, if any, stays. The board checks again that nothing uses it.',
  },
  'repair-pids': { icon: 'delete_forever', name: 'Clear the record', what: 'Removes the lane records whose process has ended.' },
  'reserved-drop': {
    icon: 'delete_forever',
    name: 'Drop',
    what: 'Takes the reservation of a ticket number that never became a ticket out of RESERVED. A number on a branch or on the base branch is refused; the highest number stays spent.',
  },
  'repair-claims': { icon: 'sync', name: 'Bring the claims in line', what: 'Brings the claims in line with their branches.' },
  'repair-prune': { icon: 'delete_forever', name: 'Forget gone worktrees', what: 'Makes git forget the worktrees whose folder is gone.' },
  'inbox-sweep': {
    icon: 'delete_forever',
    name: 'Sweep inboxes',
    what: `Removes the inboxes no lane reads and the lines of landed tickets.`,
  },
  'repair-lock': {
    icon: 'lock',
    name: 'Remove the git lock',
    what: 'Removes the git lock after the board checked again that no git process works there.',
  },
};

export const VERBS = {
  'section-pause': { object: 'section', label: 'Pause', script: 'worker', argv: (t) => ['pause', t.section] },
  'section-resume': { object: 'section', label: 'Resume', script: 'worker', argv: (t) => ['resume', t.section] },
  'section-stop': { object: 'section', label: 'Stop', script: 'worker', argv: (t) => ['stop', t.section] },
  'section-finish': { object: 'section', label: 'Finish', script: 'worker', argv: (t) => ['finish', t.section] },
  'section-abort': { object: 'section', label: 'Abort…', script: 'worker', argv: (t) => ['abort', t.section] },
  'section-abort-yes': {
    object: 'section',
    label: 'Abort: throw it away',
    script: 'worker',
    argv: (t) => ['abort', t.section, '--yes', `--listed=${t.listed}`],
    offered: true,
    danger: true,
  },
  'ticket-start': { object: 'ticket', label: 'Start alone', script: 'worker', argv: (t) => ['ticket-start', t.ticket] },
  'ticket-pause': { object: 'ticket', label: 'Pause', script: 'worker', argv: (t) => ['ticket-pause', t.ticket] },
  'ticket-resume': { object: 'ticket', label: 'Resume', script: 'worker', argv: (t) => ['ticket-resume', t.ticket] },
  'ticket-stop': { object: 'ticket', label: 'Stop', script: 'worker', argv: (t) => ['ticket-stop', t.ticket] },
  'ticket-finish': { object: 'ticket', label: 'Finish', script: 'worker', argv: (t) => ['ticket-finish', t.ticket] },
  'ticket-abort': { object: 'ticket', label: 'Abort…', script: 'worker', argv: (t) => ['ticket-abort', t.ticket] },
  'ticket-abort-yes': {
    object: 'ticket',
    label: 'Abort: throw it away',
    script: 'worker',
    argv: (t) => ['ticket-abort', t.ticket, '--yes', `--listed=${t.listed}`],
    offered: true,
    danger: true,
  },
  'ticket-takeover': { object: 'ticket', label: 'Take over…', script: 'worker', argv: (t) => ['ticket-takeover', t.ticket] },
  'ticket-takeover-adopt': {
    object: 'ticket',
    label: 'Adopt',
    script: 'worker',
    argv: (t) => ['ticket-takeover', t.ticket, '--adopt'],
    offered: true,
  },
  'ticket-takeover-discard': {
    object: 'ticket',
    label: 'Discard',
    script: 'worker',
    argv: (t) => ['ticket-takeover', t.ticket, '--discard'],
    offered: true,
    danger: true,
  },
  'ticket-release': {
    object: 'ticket',
    label: 'Hand back',
    script: 'tickets',
    argv: (t) => ['--release', t.ticket, '--root', t.worktree],
  },
  'ticket-tell': { object: 'ticket', label: 'Tell', script: 'none', page: true },
  'ticket-needs-input': { object: 'ticket', label: 'Answer', script: 'tmux', argv: walkArgv('needs-input') },
  'ticket-uat': { object: 'ticket', label: 'Walk UAT', script: 'tmux', argv: walkArgv('uat') },
  'section-needs-input': { object: 'section', label: 'Answer', script: 'tmux', argv: walkArgv('needs-input') },
  'section-uat': { object: 'section', label: 'Walk UAT', script: 'tmux', argv: walkArgv('uat') },
  'flow-start': { object: 'flow', label: 'Start all', script: 'worker', argv: () => ['start'] },
  'flow-pause': { object: 'flow', label: 'Pause all', script: 'worker', argv: () => ['pause'] },
  'flow-stop': { object: 'flow', label: 'Stop all', script: 'worker', argv: () => ['stop'] },
  'flow-resume': { object: 'flow', label: 'Resume all', script: 'worker', argv: () => ['resume'] },
  'flow-finish': { object: 'flow', label: 'Finish all', script: 'worker', argv: () => ['finish'] },
  'lane-start': { object: 'lane', label: 'Start', script: 'worker', argv: (t) => ['start', laneIdOf(t.lane)] },
  'lane-pause': { object: 'lane', label: 'Pause', script: 'worker', argv: (t) => ['pause', laneIdOf(t.lane)] },
  'lane-resume': { object: 'lane', label: 'Resume', script: 'worker', argv: (t) => ['resume', laneIdOf(t.lane)] },
  'lane-stop': { object: 'lane', label: 'Stop', script: 'worker', argv: (t) => ['stop', laneIdOf(t.lane)] },
  'lane-finish': { object: 'lane', label: 'Finish', script: 'worker', argv: (t) => ['finish', laneIdOf(t.lane)] },
  'lane-remove': { object: 'lane', label: 'Remove', script: 'worker', argv: (t) => ['remove', laneIdOf(t.lane)] },
  'lane-remove-resume': {
    object: 'lane',
    label: 'Resume the tickets, then remove',
    script: 'worker',
    argv: (t) => ['remove', laneIdOf(t.lane), '--resume'],
    offered: true,
  },
  'lane-remove-abort-yes': {
    object: 'lane',
    label: 'Abort the tickets and remove at once',
    script: 'worker',
    argv: (t) => ['remove', laneIdOf(t.lane), '--abort', '--yes', `--listed=${t.listed}`],
    offered: true,
    danger: true,
  },
  'reserved-drop': {
    object: 'reserved',
    label: 'Drop',
    script: 'worker',
    argv: (t) => ['reserved', 'drop', t.ticket],
  },
  'repair-pids': { object: 'none', label: 'Clear the record', script: 'none' },
  'repair-claims': { object: 'none', label: 'Bring the claims in line', script: 'tickets', argv: () => ['--claims'] },
  'repair-prune': { object: 'none', label: 'Forget gone worktrees', script: 'git', argv: () => ['worktree', 'prune'] },
  'inbox-sweep': { object: 'none', label: 'Sweep inboxes', script: 'worker', argv: () => ['sweep', '--inboxes'] },
  'repair-lock': { object: 'worktree', label: 'Remove the git lock', script: 'none' },
  'work-remove': { object: 'worktree', label: 'Remove worktree', script: 'work', argv: (t) => ['remove-worktree', t.worktree], danger: true },
  'folder-remove': { object: 'folder', label: 'Remove folder', script: 'work', argv: (t) => ['remove-folder', t.folder], danger: true },
  'instance-stop': { object: 'instance', label: 'Stop sandbox', script: 'work', argv: (t) => ['stop-sandbox', t.project] },
  'instance-remove': { object: 'instance', label: 'Remove sandbox', script: 'work', argv: (t) => ['remove-sandbox', t.project], danger: true },
};

// Only Start alone passes a limit: a ticket's resume past the lane limit, on a yes. A lane keeps its limits.
export const ANYWAY = Object.freeze({ 'ticket-resume-anyway': 'ticket-resume' });
for (const [verb, base] of Object.entries(ANYWAY)) {
  VERBS[verb] = { ...VERBS[base], label: `${VERBS[base].label} anyway`, argv: (t) => [...VERBS[base].argv(t), '--beyond-limit'], offered: true };
}
export const baseOf = (verb) => ANYWAY[verb] ?? verb;

export const WALKS_OFF_WHY = 'this board runs outside tmux, where walks open their windows';

export const verbLabel = (verb) => TIPS[verb]?.name ?? VERBS[verb]?.label ?? String(verb ?? '');

const lastPart = (path) => String(path ?? '').replace(/\/+$/, '').split('/').pop() ?? '';

function subjectOf(verb, target = {}, state = null) {
  const object = VERBS[verb]?.object;
  if (object === 'lane') return laneIdOf(target.lane ?? '') ?? '';
  if (object === 'ticket') return target.ticket ?? '';
  if (object === 'section') return target.section ?? '';
  if (object === 'reserved') return target.ticket ?? '';
  if (object === 'worktree') return target.worktree ? (state ? folderName(state, target.worktree) : lastPart(target.worktree)) : '';
  if (object === 'folder') return target.folder ? (state ? folderName(state, target.folder) : lastPart(target.folder)) : '';
  if (object === 'instance') {
    const root = (state?.resources?.instances?.list ?? []).find((one) => one.project === target.project)?.root;
    return root && state ? folderName(state, root) : (target.project ?? '');
  }
  return '';
}

export function commandTitle(verb, target = {}, state = null) {
  const subject = subjectOf(verb, target, state);
  if (verb === 'repair-lock') return subject ? `${verbLabel(verb)} in ${subject}` : verbLabel(verb);
  if (String(verb).startsWith('repair-')) return verbLabel(verb);
  return [verbLabel(verb), subject].filter(Boolean).join(' ');
}
const runTitle = (run) => commandTitle(run.verb, run.target ?? {});

const TIP_SCRIPTS = {
  worker: 'worker.mjs',
  tickets: 'ticket-start.mjs',
  git: 'git',
  work: 'work-act.mjs',
};

export function tipCommand(verb, target = {}, state = null) {
  const entry = VERBS[verb];
  if (!entry) return null;
  if (verb === 'ticket-tell') return `worker.mjs ticket-tell ${target.ticket ?? '<ticket>'} <text>`;
  if (Object.hasOwn(WALKS, verb)) return `walk.mjs run ${WALKS[verb]} ${quoted(target.ticket ?? target.section ?? '')}`.trim();
  if (verb === 'ticket-release') return `ticket-start.mjs --release ${target.ticket ?? '<ticket>'}`;
  if (!entry.argv || !TIP_SCRIPTS[entry.script]) return null;
  const named = { ...target };
  if (named.worktree) named.worktree = state ? folderName(state, named.worktree) : lastPart(named.worktree);
  if (named.folder) named.folder = state ? folderName(state, named.folder) : lastPart(named.folder);
  if (named.project) named.project = subjectOf(verb, target, state) || named.project;
  return `${TIP_SCRIPTS[entry.script]} ${entry.argv({ worktree: '<its worktree>', folder: '<the folder>', project: '<its sandbox>', ...named }).map((arg) => (/^<.*>$/.test(arg) ? arg : quoted(arg))).join(' ')}`.trim();
}

export const FLOW_BAR = ['flow-start', 'flow-pause', 'flow-stop', 'flow-resume', 'flow-finish'];
export const SECTION_BAR = ['section-needs-input', 'section-uat'];
export const LANE_BAR = ['lane-start', 'lane-pause', 'lane-resume', 'lane-stop', 'lane-finish', 'lane-remove'];
export const TICKET_BAR = TICKET_VERBS;
export const ASKS_FIRST = new Set(['section-abort', 'ticket-abort', 'ticket-takeover', 'work-remove', 'folder-remove', 'instance-remove']);
export function asksFirst(state, verb, target = {}) {
  if (ASKS_FIRST.has(verb) || verb === 'discard') return true;
  if (verb !== 'lane-remove' || !target?.lane) return false;
  const lane = lanesOf(state).find((one) => one.id === laneIdOf(target.lane));
  return Boolean(lane?.runs && ((lane.tickets ?? []).length || (lane.parked ?? []).length || lane.start));
}

export const isVerb = (verb) => typeof verb === 'string' && Object.hasOwn(VERBS, verb);
export const targetKey = (verb, target) => {
  const object = VERBS[verb]?.object;
  if (object === 'section') return `section:${target.section}`;
  if (object === 'ticket') return `ticket:${target.ticket}`;
  if (object === 'flow') return `flow:${verb}`;
  if (object === 'lane') return `lane:${target.lane}`;
  if (object === 'reserved') return `reserved:${target.ticket}`;
  if (object === 'worktree') return `worktree:${target.worktree}`;
  if (object === 'folder') return `folder:${target.folder}`;
  if (object === 'instance') return `instance:${target.project}`;
  return `repair:${verb}`;
};

export function objectKey(verb, target = {}) {
  const object = VERBS[verb]?.object;
  if (object === 'flow') return 'flow';
  if (object === 'instance') return `sandbox:${target.project}`;
  return targetKey(verb, target);
}

export function commandOf(verb, target) {
  const entry = VERBS[verb];
  const scripts = {
    worker: 'node .claude-flow/scripts/lanes/worker.mjs',
    tickets: 'node .claude-flow/scripts/lanes/ticket-start.mjs',
    git: 'git',
    tmux: 'tmux',
    work: 'node .claude-flow/gui/work-act.mjs',
  };
  if (verb === 'repair-lock') return `rm ${target.worktree ?? '<the worktree>'}'s index.lock, after the board checked it again`;
  if (verb === 'repair-pids') return "remove the pid files whose process runs no lane, by worker.mjs's dropDeadPidFiles";
  if (!entry?.argv || !scripts[entry.script]) return null;
  const env = entry.lane ? `FLOW_LANE=${entry.lane(target)} ` : '';
  const argv = entry.argv({ worktree: '<its worktree>', folder: '<the folder>', project: '<its sandbox>', ...target });
  return `${env}${scripts[entry.script]} ${(['tmux', 'worker'].includes(entry.script) ? argv.map(quoted) : argv).join(' ')}`;
}

const lanesOf = (state) => (Array.isArray(state?.lanes) ? state.lanes : []);
const liveSession = (lane) => (lane?.session?.paneAlive === true ? lane.session : null);

const liveLanding = (lane) => (lane?.landing?.paneAlive === true ? lane.landing : null);

function pausedRole(lane, session, marks) {
  if (!session) return false;
  const started = Date.parse(session.started) || 0;
  const since = (iso) => Boolean(iso) && Date.parse(iso) >= started;
  return Boolean(session.paused) || marks.some((name) => since(lane.marks?.[name]));
}

export const pausedNow = (lane) => pausedRole(lane, liveSession(lane), ['pause', 'paused']);
export const landingPausedNow = (lane) => pausedRole(lane, liveLanding(lane), ['landingPause', 'landingPaused']);
export { liveLanding, liveSession };

const reopenable = (lane) => Boolean(lane?.marks?.reopen) && !lane?.session?.paneAlive;
const restartsAfterStop = (lane) => !lane.runs && lane.marks?.ended?.reason === 'stop' && (lane.parked ?? []).length > 0;
const pausedPaneGone = (lane) => Boolean(lane.session?.ticket) && !lane.session.paneAlive && Boolean(lane.marks?.pause || lane.marks?.paused);

const isAbort = (verb) => /-abort(?:-yes)?$/.test(verb);

export function blockingRun(running, verb, key) {
  return (running ?? []).find((run) => run.key === key && (!isAbort(verb) || !/-pause$/.test(run.verb))) ?? null;
}

function busy(state, verb, key) {
  const run = blockingRun(state?.actions?.running, verb, key);
  return run ? `${verbLabel(run.verb)} runs for it now` : null;
}

export function sectionFacts(state, id) {
  const lanes = lanesOf(state).filter((one) => one.kind === 'section' && (one.block ?? one.section) === id);
  return { lane: lanes.find((one) => one.runs) ?? lanes[0] ?? null, lanes };
}

export function sectionOfTicket(state, id) {
  return (state?.plan ?? []).find((section) => (section.tickets ?? []).some((row) => row.id === id)) ?? null;
}

export function ticketFacts(state, id) {
  const machine = state?.machine ?? null;
  const own = machine ? `${machine}/${ticketLane(id)}` : null;
  const claims = (state?.coordination?.claims ?? []).filter((claim) => claim.id === id);
  const claim = claims.find((one) => one.lane === own) ?? claims[0] ?? null;
  const lane = lanesOf(state).find((one) => one.id === ticketLane(id)) ?? null;
  const sessions = lanesOf(state).filter((one) => one.session?.ticket === id && liveSession(one));
  const section = sectionOfTicket(state, id);
  const worktree = claim
    ? ((state?.worktrees ?? []).find((tree) => !tree.main && tree.branch && tree.branch === branchOf(claim.branch)) ?? null)
    : null;
  return {
    ticket: state?.tickets?.[id] ?? null,
    claim,
    ownClaim: Boolean(claim && claim.lane === own),
    otherClaim: claims.find((one) => one.lane !== own) ?? null,
    otherMachine: Boolean(claim && machine && hostOf(claim.lane) !== machine),
    lane,
    sessions,
    section,
    worktree,
  };
}

function tmuxWhy(state) {
  const tmux = state?.board?.tmux;
  if (!tmux?.session) return 'this board runs outside tmux, where the lanes run';
  if ((tmux.workers ?? []).some((name) => name !== tmux.session)) return 'this board runs in another tmux session than the lanes';
  return null;
}

const itIs = (status) => (status === 'needs-input' ? 'it is stopped on a question' : `it is ${statusWord(status)}`);

function walkAvailability(state, verb, ticket) {
  const walk = WALKS[verb];
  if (ticket.status !== walk) {
    const only = walk === 'uat' ? 'not at UAT: only a ticket at UAT has a UAT to walk' : 'not at needs input: only a ticket stopped on a question has questions to answer';
    return no(`${itIs(ticket.status)} now, ${only}`);
  }
  if (walk === 'needs-input' && !ticket.needsInput) return no(`its Needs input part on ${baseName()} is empty: there is no question to answer`);
  if (!state?.board?.tmux?.session) return no(WALKS_OFF_WHY);
  return ok;
}

function sectionAvailability(state, verb, target) {
  const plan = state?.plan;
  if (!Array.isArray(plan) || !state?.coordination || !Array.isArray(state?.lanes)) {
    return no('the board has not read the plan, the coordination branch and the lanes yet');
  }
  if (!plan.some((section) => section.id === target.section)) return no(`${target.section} is no block of the plan`);
  if (verb === 'section-needs-input' || verb === 'section-uat') {
    const planned = plan.find((section) => section.id === target.section);
    if (verb === 'section-uat' && !(planned.tickets ?? []).some((row) => row.status === 'uat')) {
      return no(`no ticket of it is at UAT on ${baseName()}: nothing to walk`);
    }
    if (verb === 'section-needs-input' && !(planned.tickets ?? []).some((row) => row.status === 'needs-input' && state?.tickets?.[row.id]?.needsInput)) {
      return no(`no ticket of it at needs input has a question in its Needs input part on ${baseName()}: nothing to answer`);
    }
    if (!state?.board?.tmux?.session) return no(WALKS_OFF_WHY);
    return ok;
  }
  const facts = sectionFacts(state, target.section);
  const verdicts = facts.lanes.map((lane) => laneVerdict(state, verb, lane));
  return verdicts.find((one) => one.ok) ?? verdicts[0] ?? no('no lane of this machine works it');
}

function laneVerdict(state, verb, lane) {
  const session = liveSession(lane);
  const paused = pausedNow(lane);
  switch (verb) {
    case 'section-pause':
      if (!session) return no(lane.runs ? 'its lane runs no session now' : 'its lane does not run');
      if (lane.marks?.end) return no(`${session.ticket} has ended`);
      return paused ? no('it is paused already') : ok;
    case 'section-resume':
      if (allRunning(state)) return no(allRunning(state));
      return paused || reopenable(lane) ? ok : no('it is not paused or stopped');
    case 'section-stop':
      if (!lane.runs) return no('its lane does not run');
      if (paused) return no('it is paused: resume first');
      return ok;
    case 'section-finish':
      if (!lane.runs) return no('its lane does not run');
      if (paused) return no('it is paused: resume first');
      if (lane.marks?.finish) return no('it ends after its ticket already');
      return ok;
    case 'section-abort':
    case 'section-abort-yes':
      if (!lane.runs && !session && !lane.ticket) return no('its lane does not run and holds no ticket');
      return ok;
    default:
      return no('no verb of a block');
  }
}

function laneVerbVerdict(state, verb, lane) {
  const session = liveSession(lane);
  const landing = liveLanding(lane);
  const sessionPaused = pausedNow(lane);
  const landingPaused = landingPausedNow(lane);
  const paused = sessionPaused || landingPaused;
  const restarts = restartsAfterStop(lane);
  switch (verb) {
    case 'lane-pause':
      if (!session && !landing) return no(lane.runs ? 'it runs no session now' : 'it does not run');
      if (landing && !landingPaused) return ok;
      if (session && lane.marks?.end) return no(`${session.ticket} has ended`);
      return session && !sessionPaused ? ok : no('it is paused already');
    case 'lane-resume':
      if (allRunning(state)) return no(allRunning(state));
      return paused || reopenable(lane) || restarts || lane.marks?.finish ? ok : no('it is not paused, stopped or finishing');
    case 'lane-stop':
      if (!lane.runs && !session && !landing) return no('it does not run');
      if (paused) return no('it is paused: resume first');
      return ok;
    case 'lane-finish':
      if (paused) return no('it is paused: resume first');
      if (!lane.runs) return no('it does not run');
      if (lane.marks?.finish) return no('it ends after its ticket already: Resume cancels the finish');
      return ok;
    default:
      return no('no verb of a lane');
  }
}

function laneRemoveAvailability(state, verb, target) {
  if (!Array.isArray(state?.lanes)) return no('the board has not read the lanes yet');
  if (hostOf(target.lane) !== state?.machine) return no(`${laneIdOf(target.lane)} is a lane of another machine`);
  const id = laneIdOf(target.lane);
  if (!/^lane-[1-9]\d*$/.test(id)) return no(`${id} is no lane of the pools: only lane-<n> is removed`);
  const lane = lanesOf(state).find((one) => one.id === id);
  if (!lane) return no('no lane of this machine has that id');
  const answers = pausedNow(lane) || landingPausedNow(lane) || reopenable(lane);
  if (verb === 'lane-remove' && lane.removing && !answers) return no('it is being removed already: it goes after its last landing');
  return ok;
}

function laneVerbAvailability(state, verb, target) {
  if (!Array.isArray(state?.lanes)) return no('the board has not read the lanes yet');
  if (hostOf(target.lane) !== state?.machine) return no(`${laneIdOf(target.lane)} is a lane of another machine`);
  const id = laneIdOf(target.lane);
  if (!/^lane-[1-9]\d*$/.test(id)) return no(`${id} is no lane`);
  const lane = lanesOf(state).find((one) => one.id === id);
  if (!lane) return no('no lane of this machine has that id');
  return laneVerbVerdict(state, verb, lane);
}

const FLOW_STARTS = new Set(['flow-start', 'flow-resume']);
export const WAITS_ON_ALL = new Set(['lane-start', 'lane-resume', 'section-resume']);
export const waitsOnAllVerb = (verb) => WAITS_ON_ALL.has(baseOf(verb));
const STARTS = new Set([
  'section-resume',
  'ticket-start',
  'ticket-resume',
  'lane-start',
  'lane-resume',
  ...Object.keys(ANYWAY),
  ...FLOW_STARTS,
]);
const runningOf = (state, verbs) => (state?.actions?.running ?? []).find((run) => verbs.has(run.verb)) ?? null;

const ALL_WORDS = { 'flow-start': 'start all', 'flow-resume': 'resume all' };
function allRunning(state) {
  const run = runningOf(state, FLOW_STARTS);
  return run ? `${ALL_WORDS[run.verb]} runs now: wait until it is through` : null;
}

function definedLanes(state) {
  const ids = new Set();
  for (const row of Array.isArray(state?.poolAssignments) ? state.poolAssignments : []) ids.add(laneIdOf(row.lane));
  for (const claim of state?.coordination?.claims ?? []) {
    if (hostOf(claim.lane) === state?.machine) ids.add(laneIdOf(claim.lane));
  }
  for (const lane of lanesOf(state)) {
    if ((lane.parked ?? []).length) ids.add(lane.id);
  }
  return [...ids].filter((id) => /^(?:lane|section)-[1-9]\d*$/.test(id)).map((id) => ({ id, runs: Boolean(lanesOf(state).find((lane) => lane.id === id)?.runs) }));
}

function flowAvailability(state, verb) {
  if (!Array.isArray(state?.plan) || !state?.coordination || !Array.isArray(state?.lanes)) {
    return no('the board has not read the plan, the coordination branch and the lanes yet');
  }
  switch (verb) {
    case 'flow-start': {
      if (tmuxWhy(state)) return no(tmuxWhy(state));
      const starting = runningOf(state, STARTS);
      if (starting) return no(`${runTitle(starting)} runs now: start all waits until it is through`);
      if (state.limits?.problem) return no(`${LIMITS_FILE_WORDS} is refused: ${limitsReason(state.limits.problem)}`);
      if (!state.limits) return no('the board has not read the lane limits yet');
      const defined = definedLanes(state);
      if (!defined.length) return no('no lane is defined on this machine: + Lane adds one');
      return defined.some((one) => !one.runs) ? ok : no('every defined lane runs');
    }
    case 'flow-resume': {
      const starting = runningOf(state, STARTS);
      if (starting) return no(`${runTitle(starting)} runs now: resume all waits until it is through`);
      return lanesOf(state).some((lane) => laneVerbVerdict(state, 'lane-resume', lane).ok || pausedPaneGone(lane))
        ? ok
        : no('no lane of this machine is paused, stopped or finishing');
    }
    case 'flow-pause':
      return lanesOf(state).some((lane) => liveSession(lane) && !pausedNow(lane) && !lane.marks?.end)
        ? ok
        : no('no lane of this machine runs a session that is not paused');
    case 'flow-stop':
    case 'flow-finish':
      return lanesOf(state).some((lane) => lane.runs) ? ok : no('no lane of this machine runs');
    default:
      return no('no verb of the flow');
  }
}

function ticketAvailability(state, verb, target) {
  if (!state?.tickets || !state?.coordination || !Array.isArray(state?.lanes)) {
    return no('the board has not read the tickets, the coordination branch and the lanes yet');
  }
  const facts = ticketFacts(state, target.ticket);
  if (!facts.ticket) return no(`${target.ticket} is no ticket on ${baseName()}`);
  if (verb === 'ticket-tell') return ok;
  if (Object.hasOwn(WALKS, verb)) return walkAvailability(state, verb, facts.ticket);
  if (verb.startsWith('ticket-takeover')) {
    if (!facts.otherClaim) return no(`no other lane holds a claim of ${target.ticket}`);
    return ok;
  }
  if (facts.otherMachine) return no(`${laneLabel(state, facts.claim.lane)} builds it`);
  const lane = facts.lane;
  const session = liveSession(lane);
  const paused = pausedNow(lane);
  const byOther = facts.sessions.find((one) => one.id !== ticketLane(target.ticket));
  const sectionWorker = byOther ? `${byOther.id} works it: steer it with ${byOther.id} in Lanes` : null;
  switch (verb) {
    case 'ticket-start': {
      if (byOther) return no(`${byOther.id} works it already`);
      if (lane?.runs) return no('its own lane runs already');
      if (allRunning(state)) return no(allRunning(state));
      if (facts.otherClaim) return no(`${laneLabel(state, facts.otherClaim.lane)} holds its claim: take it over first`);
      if (!facts.ownClaim) {
        if (!['todo', 'reopened'].includes(facts.ticket.status)) return no(`${itIs(facts.ticket.status)}: only a ticket to do or reopened is started`);
      }
      return tmuxWhy(state) ? no(tmuxWhy(state)) : ok;
    }
    case 'ticket-pause':
      if (!session) return no(sectionWorker ?? 'no lane runs a session of it');
      if (lane.marks?.end) return no(`${session.ticket} has ended`);
      return paused ? no('it is paused already') : ok;
    case 'ticket-resume':
      if (allRunning(state)) return no(allRunning(state));
      return paused || reopenable(lane) ? ok : no(sectionWorker ?? 'it is not paused or stopped');
    case 'ticket-stop':
      if (paused) return no('it is paused: resume first');
      if (!lane?.runs) return no(sectionWorker ?? 'no lane runs it');
      return ok;
    case 'ticket-finish':
      if (paused) return no('it is paused: resume first');
      if (!lane?.runs) return no(sectionWorker ?? 'no lane runs it');
      if (lane.marks?.finish) return no('it ends after its ticket already');
      return ok;
    case 'ticket-abort':
    case 'ticket-abort-yes':
      if (lanesOf(state).some((one) => one.start?.ticket === target.ticket)) return ok;
      if (facts.otherClaim && !FEED_LANE.test(laneIdOf(facts.otherClaim.lane))) {
        return no(`${laneLabel(state, facts.otherClaim.lane)} holds its claim, and that lane takes from no pool`);
      }
      if (facts.otherClaim) return ok;
      if (!lane?.runs && !session && !facts.ownClaim) return no(sectionWorker ?? 'no lane runs it or holds it');
      return ok;
    case 'ticket-release': {
      if (!facts.claim) return no('no claim of it is open');
      if (hostOf(facts.claim.lane) !== state.machine) return no(`${laneLabel(state, facts.claim.lane)} holds its claim`);
      if (!WORKER_LANE.test(laneIdOf(facts.claim.lane))) {
        return no('a session that no lane started holds its claim: that session hands it back');
      }
      if (facts.sessions.length) return no(`a session of it runs on ${facts.sessions[0].id}: stop or abort it first`);
      const holder = lanesOf(state).find((one) => one.id === laneIdOf(facts.claim.lane));
      if (holder?.runs) return no(`${holder.id} still runs: stop it first`);
      if (!facts.worktree) return no(`no worktree of this machine stands on ${branchOf(facts.claim.branch)}`);
      return ok;
    }
    default:
      return no('no verb of a ticket');
  }
}

function repairAvailability(state, verb, target) {
  if (verb === 'repair-pids') {
    return (state?.leftovers?.pids ?? []).length ? ok : no('no lane record names a process that has ended');
  }
  if (verb === 'inbox-sweep') {
    return Array.isArray(state?.inboxes) && state.inboxes.length ? ok : no('there is no inbox');
  }
  if (verb === 'repair-claims') {
    const stale = (state?.coordination?.claims ?? []).filter((claim) => /branch is gone/.test(String(claim.state ?? '')));
    return stale.length ? ok : no('every claim has its branch on the remote');
  }
  if (verb === 'repair-prune') {
    const gone = (state?.worktrees ?? []).filter((tree) => tree.missing || tree.prunable);
    if (!gone.length) return no('every worktree record has its folder');
    const claims = state?.coordination?.claims ?? [];
    const held = gone.find((tree) => tree.branch && claims.some((claim) => branchOf(claim.branch) === tree.branch));
    if (held) {
      return no(`the record of ${folderName(state, held.path)} carries the open claim of ${held.branch}: Abort needs it to prove what its lane made`);
    }
    return ok;
  }
  if (verb === 'repair-lock') {
    const tree = (state?.worktrees ?? []).find((one) => one.path === target.worktree);
    if (!tree) return no('no such worktree');
    const lock = tree.indexLock;
    if (!lock) return no('it has no git lock');
    if (lock.ageSeconds < LOCK_MIN_SECONDS) return no(`the git lock is ${Math.round(lock.ageSeconds / 60)} min old; a commit may still write it`);
    if (lock.git === true) return no('a git process works in that worktree');
    if (lock.git !== false) return no('the processes of this machine cannot be read');
    return ok;
  }
  return no('no repair');
}

function workAvailability(state, verb, target) {
  const { rows, row } = workRowOf(state, verb, target);
  if (!rows) return no('the board has not read the worktrees and the sandboxes yet');
  const sandboxes = state?.resources?.instances;
  if (sandboxes?.error) return no('the sandboxes could not be read');
  if (sandboxes?.list == null) return no('the sandboxes are not read yet');
  if (!Array.isArray(state?.coordination?.claims)) return no('the claims on the coordination branch are not read yet');
  if (verb !== 'instance-stop' && state?.refreshed?.remote?.stale) {
    return no('the coordination branch could not be reached at the last read, so the claims may be out of date');
  }
  if (verb !== 'instance-stop' && state?.refreshed?.local?.coordination !== state?.refreshed?.remote?.coordination) {
    return no('the claims were not read at their newest state, so they may be out of date');
  }
  if (!row) {
    return no(
      verb === 'work-remove'
        ? 'no such worktree on this machine'
        : verb === 'folder-remove'
          ? 'no such folder git no longer knows on this machine'
          : 'no such sandbox on this machine',
    );
  }
  const touching = (state?.actions?.running ?? []).find(
    (run) =>
      WORK_VERBS.includes(run.verb) &&
      ((row.tree && run.target?.worktree === row.tree.path) ||
        (row.folder && run.target?.folder === row.folder.path) ||
        (row.instance && run.target?.project === row.instance.project)),
  );
  if (touching) return no(`${verbLabel(touching.verb)} runs for it now`);
  if (row.actions.includes(verb)) return ok;
  if (verb === 'instance-stop' && !(row.instance?.total > 0)) return no('its sandbox is not running');
  return no(row.why ?? `${row.state}: not offered for this row`);
}

export const PENDING = 'pending';
export const HOLDS = 'holds';

const shows = (state, words) => ({ state, words });
const LANE_VERBS = ['lane-pause', 'lane-resume', 'lane-stop', 'lane-finish'];
export const RESUMED_MS = 10 * 60e3;

function askedNow(state, verb, target) {
  const key = targetKey(verb, target);
  return (state?.actions?.running ?? []).some((run) => run.verb === verb && run.key === key);
}

function lastLaneVerb(state, target) {
  const key = targetKey('lane-pause', target);
  return (state?.actions?.recent ?? []).find((run) => LANE_VERBS.includes(run.verb) && run.key === key) ?? null;
}

function pauseShows(lane) {
  const session = pausedNow(lane);
  const landing = landingPausedNow(lane);
  if (!session && !landing) return null;
  const done = (record) => Boolean(record) && !record.waiting;
  const frozen = (!session || done(lane.marks?.frozen)) && (!landing || done(lane.marks?.landingFrozen));
  const waits = [lane.marks?.frozen, lane.marks?.landingFrozen].some((record) => record?.waiting && Date.now() - (Date.parse(record.at) || 0) < 5 * 60e3);
  return frozen
    ? shows(HOLDS, 'paused: its commands are frozen, its sandbox is stopped')
    : shows(PENDING, waits ? 'pausing: it waits up to 30 s for a git command of the session to end; a Resume is refused until then' : 'pausing: its commands are not frozen yet');
}

function stopShows(lane) {
  if (lane.marks?.reopen && !liveSession(lane) && !lane.runs) return shows(HOLDS, 'stopped: Resume reopens its session');
  const asked = (liveSession(lane) && (lane.marks?.stop || lane.marks?.stopped)) || (liveLanding(lane) && (lane.marks?.landingStop || lane.marks?.landingStopped));
  return asked ? shows(PENDING, 'stopping: its sessions commit and close') : null;
}

function finishShows(lane) {
  if (!lane.marks?.finish || !lane.runs) return null;
  const whose = 'finishing';
  const working = liveSession(lane) && !lane.marks?.end;
  return working
    ? shows(PENDING, `${whose}: ${liveSession(lane).ticket} is still in work`)
    : shows(HOLDS, `${whose}: nothing left but its landings, then it ends`);
}

function resumeShows(state, lane, target) {
  if (lane.marks?.reopen && lane.runs && !liveSession(lane)) return shows(PENDING, 'resuming: its session is being reopened');
  const last = lastLaneVerb(state, target);
  const held = pausedNow(lane) || landingPausedNow(lane) || reopenable(lane) || lane.marks?.finish;
  const recent = Date.now() - (Date.parse(last?.ended) || 0) < RESUMED_MS;
  if (last?.verb === 'lane-resume' && last.exit === 0 && recent && lane.runs && !held) return shows(HOLDS, 'running again');
  return null;
}

function removeShows(lane) {
  if (!lane.removing) return null;
  return lane.runs || holdsWork(lane)
    ? shows(PENDING, 'being removed: it lands what it holds, then ends and its files go')
    : shows(HOLDS, 'being removed: its files go with the next read');
}

export function laneShows(state, verb, target) {
  if (!(LANE_VERBS.includes(verb) || verb === 'lane-remove') || !target?.lane) return null;
  const lane = lanesOf(state).find((one) => one.id === laneIdOf(target.lane));
  if (!lane) return null;
  const read =
    verb === 'lane-pause'
      ? pauseShows(lane)
      : verb === 'lane-stop'
        ? stopShows(lane)
        : verb === 'lane-finish'
          ? finishShows(lane)
          : verb === 'lane-remove'
            ? removeShows(lane)
            : resumeShows(state, lane, target);
  if (read) return read;
  return askedNow(state, verb, target) ? shows(PENDING, `${VERBS[verb].label.toLowerCase()} asked: it has not taken effect yet`) : null;
}

export function flowShows(state, verb) {
  return askedNow(state, verb, {}) ? shows(PENDING, `${VERBS[verb].label.toLowerCase()} asked: it has not taken effect yet`) : null;
}

export function availability(state, verb, target = {}) {
  const entry = VERBS[verb];
  if (!entry) return no('no such verb');
  const running = busy(state, verb, targetKey(verb, target));
  if (running) return no(running);
  if (ANYWAY[verb]) return availability(state, ANYWAY[verb], target);
  if (entry.object === 'section') return sectionAvailability(state, verb, target);
  if (entry.object === 'ticket') return ticketAvailability(state, verb, target);
  if (entry.object === 'flow') return flowAvailability(state, verb);
  if (entry.object === 'reserved') {
    return (state?.coordination?.strays ?? []).some((stray) => stray.id === target.ticket)
      ? ok
      : no('That reservation is no longer reported: it has a ticket now, or it is gone.');
  }
  if (verb === 'lane-start') return laneStartAvailability(state, target);
  if (/^lane-(?:pause|resume|stop|finish)$/.test(verb)) return laneVerbAvailability(state, verb, target);
  if (/^lane-remove/.test(verb)) return laneRemoveAvailability(state, verb, target);
  if (WORK_VERBS.includes(verb)) return workAvailability(state, verb, target);
  return repairAvailability(state, verb, target);
}

const holdsWork = (lane) =>
  Boolean(lane && ((lane.tickets ?? []).length || lane.session || lane.landing || lane.ticket || (lane.parked ?? []).length || lane.marks?.reopen || lane.marks?.stop || lane.marks?.stopped));

function noPool(state, id, lane) {
  const rows = state?.poolAssignments;
  const pools = (Array.isArray(rows) ? (rows.find((one) => one.lane === id)?.pools ?? []) : null) ?? lane?.pools ?? null;
  return Array.isArray(pools) && pools.length === 0 && !holdsWork(lane);
}

function laneStartAvailability(state, target) {
  if (hostOf(target.lane) !== state?.machine) return no(`${laneIdOf(target.lane)} is a lane of another machine`);
  const id = laneIdOf(target.lane);
  if (!/^lane-[1-9]\d*$/.test(id)) return no(`${id} is no lane`);
  const lane = lanesOf(state).find((one) => one.id === id);
  if (lane?.runs) return no('it runs already');
  if (allRunning(state)) return no(allRunning(state));
  if (lane?.removing && !holdsWork(lane)) return no('it is being removed and holds nothing to land: it takes no start');
  if (noPool(state, id, lane)) return no('no pool');
  return tmuxWhy(state) ? no(tmuxWhy(state)) : ok;
}

export function targetOf(verb, body) {
  const entry = VERBS[verb];
  const target = {};
  if (entry.object === 'section') {
    if (typeof body.section !== 'string' || body.section.trim() === '' || body.section !== body.section.trim() || /\p{Cc}/u.test(body.section)) return null;
    target.section = body.section;
  }
  if (entry.object === 'ticket') {
    if (typeof body.ticket !== 'string' || !TICKET_ID.test(body.ticket)) return null;
    target.ticket = body.ticket;
  }
  if (entry.object === 'lane') {
    if (typeof body.lane !== 'string' || !/^[A-Za-z0-9._-]+\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.lane)) return null;
    target.lane = body.lane;
  }
  if (entry.object === 'reserved') {
    if (typeof body.ticket !== 'string' || !TICKET_ID.test(body.ticket)) return null;
    target.ticket = body.ticket;
  }
  if (entry.object === 'worktree') {
    if (typeof body.worktree !== 'string' || !body.worktree.startsWith('/')) return null;
    target.worktree = body.worktree;
  }
  if (entry.object === 'folder') {
    if (typeof body.folder !== 'string' || !body.folder.startsWith('/')) return null;
    target.folder = body.folder;
  }
  if (entry.object === 'instance') {
    if (typeof body.project !== 'string' || !PROJECT.test(body.project)) return null;
    target.project = body.project;
  }
  if (/-yes$/.test(verb)) {
    if (typeof body.listed !== 'string' || !LISTED.test(body.listed)) return null;
    target.listed = body.listed;
  }
  return target;
}

const ANYWAY_SHORT = { 'ticket-resume-anyway': 'It resumes past the lane limit, once.' };
export const offerShort = (verb) => OFFER_WORDS[verb] ?? ANYWAY_SHORT[verb] ?? null;

const OBJECT_WORDS = { lane: 'this lane', ticket: 'this ticket', section: 'this block', flow: 'every lane', worktree: 'this worktree', folder: 'this folder', instance: 'this sandbox' };

const isoNow = () => new Date().toISOString();
const without = (marks, names) => Object.fromEntries(Object.entries(marks ?? {}).filter(([name]) => !names.includes(name)));

function projectLane(lane, verb) {
  const next = { ...lane, marks: { ...(lane.marks ?? {}) } };
  const session = liveSession(lane);
  const landing = liveLanding(lane);
  switch (verb) {
    case 'lane-pause':
      if (session) next.session = { ...lane.session, paused: true };
      if (landing) next.landing = { ...lane.landing, paused: true };
      break;
    case 'lane-resume':
      next.marks = without(next.marks, ['pause', 'paused', 'landingPause', 'landingPaused', 'reopen', 'finish', 'stop', 'stopped', 'ended']);
      if (lane.session) next.session = { ...lane.session, paused: false };
      if (lane.landing) next.landing = { ...lane.landing, paused: false };
      next.runs = true;
      break;
    case 'lane-stop':
      next.runs = false;
      next.session = lane.session ? { ...lane.session, paneAlive: false } : null;
      next.landing = lane.landing ? { ...lane.landing, paneAlive: false } : null;
      next.marks = { ...next.marks, reopen: next.marks.reopen ?? isoNow(), stop: isoNow(), ended: { reason: 'stop' } };
      break;
    case 'lane-finish':
      next.marks = { ...next.marks, finish: isoNow() };
      break;
    case 'lane-start':
      next.runs = true;
      break;
    case 'lane-remove':
      next.removing = true;
      break;
    default:
  }
  return next;
}

export function afterLine(state, key, entries = []) {
  const ahead = (entries ?? []).filter((entry) => entry.key === key);
  const theirs = new Set(ahead.filter((entry) => isVerb(entry.verb ?? entry.kind)).map((entry) => targetKey(entry.verb ?? entry.kind, entry.target ?? {})));
  const running = (state?.actions?.running ?? []).filter((run) => !theirs.has(run.key));
  const next = { ...state, actions: { ...(state?.actions ?? {}), running } };
  if (!ahead.length) return next;
  if (key.startsWith('lane:')) {
    const id = laneIdOf(key.slice('lane:'.length));
    next.lanes = lanesOf(state).map((lane) =>
      lane.id === id ? ahead.reduce((one, entry) => projectLane(one, entry.verb ?? entry.kind), lane) : lane,
    );
  } else if (key.startsWith('ticket:')) {
    const ticket = key.slice('ticket:'.length);
    const starts = ahead.some((entry) => /^ticket-start/.test(entry.verb ?? entry.kind));
    const claims = state?.coordination?.claims ?? [];
    if (starts && !claims.some((claim) => claim.id === ticket && !claim.gone)) {
      next.coordination = { ...state.coordination, claims: [...claims, { id: ticket, lane: `${state?.machine}/${ticketLane(ticket)}`, projected: true }] };
    }
  }
  return next;
}

const SUBJECT_WORDS = { lane: (t) => laneIdOf(t.lane ?? '') ?? '', ticket: (t) => t.ticket ?? '', section: (t) => t.section ?? '', flow: () => 'all lanes' };
const WAIT_REASONS = [
  [/^it is paused: resume first$/, (verb) => `a paused lane does not ${String(verb).replace(/^[a-z]+-/, '')}. Resume it first`],
  [/^it is paused already$/, () => 'it is paused already'],
];
const reasonOf = (verb, why) => {
  for (const [pattern, words] of WAIT_REASONS) if (pattern.test(why)) return words(verb);
  return why;
};

const withoutFlowStarts = (state) => ({
  ...state,
  actions: { ...(state?.actions ?? {}), running: (state?.actions?.running ?? []).filter((run) => !FLOW_STARTS.has(run.verb)) },
});

export function judge(state, verb, target = {}, entries = []) {
  const key = objectKey(verb, target);
  const ahead = (entries ?? []).filter((entry) => entry.key === key);
  const last = ahead.at(-1) ?? null;
  if (!state) return { fits: true, place: ahead.length + 1, ahead: last, why: null, tip: null, suffix: '' };
  const given = ahead.find((entry) => (entry.verb ?? entry.kind) === verb);
  if (given) {
    return { fits: true, place: ahead.indexOf(given) + 1, ahead: given, why: null, tip: `${verbLabel(verb)} is already given here; a click shows its line.`, suffix: '' };
  }
  const verdict = availability(afterLine(waitsOnAllVerb(verb) ? withoutFlowStarts(state) : state, key, ahead), verb, target);
  if (!ahead.length) return { fits: verdict.ok, place: 1, ahead: null, why: verdict.ok ? null : verdict.why, tip: null, suffix: '' };
  if (!verdict.ok) {
    const subject = (SUBJECT_WORDS[VERBS[verb]?.object] ?? (() => ''))(target);
    const aheadName = verbLabel(last.verb ?? last.kind);
    return {
      fits: false,
      place: null,
      ahead: last,
      why: `${verbLabel(verb)} · not now: ${aheadName} comes first on ${subject}, and ${reasonOf(verb, verdict.why)}.`,
      tip: null,
      suffix: '',
    };
  }
  const place = ahead.length + 1;
  const where = OBJECT_WORDS[VERBS[verb]?.object] ?? 'this object';
  const aheadName = verbLabel(last.verb ?? last.kind);
  const state_ = last.phase === 'noreply' ? 'has no reply yet' : 'runs';
  return {
    fits: true,
    place,
    ahead: last,
    why: null,
    tip: `Given now, it waits ${ordinal(place)}: ${aheadName} ${state_} on ${where}.`,
    suffix: `(waits ${ordinal(place)} if given now)`,
  };
}
