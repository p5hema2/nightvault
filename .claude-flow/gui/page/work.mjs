// managed by the flow -- an update replaces this file
import { baseName, folderName } from './words.mjs';

export const SCRATCH_IDLE_MS = 24 * 60 * 60_000;
export const FILING_IDLE_MS = 24 * 60 * 60_000;

export const WORK_GROUPS = [
  {
    key: 'leftovers',
    heading: 'Leftovers',
    explanation: 'Worktrees, sandboxes and folders nothing owns any more; removable unless they hold unsaved work.',
  },
  { key: 'work', heading: 'Tickets in work', explanation: 'Worktrees of claimed tickets and walks, each with the sandbox it is tried in.' },
  {
    key: 'filing',
    heading: 'Tickets being filed',
    explanation: 'New tickets and the board’s edits on their way to the base branch, with their place in the merge queue.',
  },
  { key: 'main', heading: 'Main checkout', explanation: 'The checkout on the base branch that the board and the flow’s scripts run from.' },
  { key: 'master-run', heading: 'Master run', explanation: 'The worktree for full gate runs on the newest tip of the base branch.' },
];

export const NO_SANDBOX = 'no sandbox running';
export const COMPLETE = 'complete';

const hostOf = (lane) => (typeof lane === 'string' && lane.includes('/') ? lane.slice(0, lane.lastIndexOf('/')) : null);
const branchOf = (ref) => String(ref ?? '').replace(/^origin\//, '');
const pathKey = (path) => String(path ?? '').replace(/\/+$/, '');
const baseOf = (path) => pathKey(path).split('/').pop() ?? '';
const workerOf = (lane) => String(lane ?? '').slice(String(lane ?? '').lastIndexOf('/') + 1);
const TASKS_BRANCH = /^docs\/tasks-/;
const subjectTicket = (subject) => /\(([A-Z][A-Za-z]*-\d+)(?:,\s*[A-Z][A-Za-z]*-\d+)*\)\s*$/.exec(String(subject ?? ''))?.[1] ?? null;
const at = (iso) => {
  const ms = Date.parse(iso ?? '');
  return Number.isFinite(ms) ? ms : null;
};
const counted = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function ownerOf(state, tree, claim) {
  const path = pathKey(tree.path);
  if (tree.main) return { kind: 'main', words: 'the main checkout' };
  const run = state.masterRun;
  if (run && pathKey(run.path) === path) {
    return run.running
      ? { kind: 'master-run', running: true, since: run.since, words: 'master run · in use' }
      : { kind: 'master-run', running: false, since: run.lastAt, words: 'master run · idle' };
  }
  if (pathKey(state.board?.editsWorktree) === path || pathKey(state.edits?.worktree) === path) return { kind: 'board', words: 'the board’s edits' };
  if (tree.marker?.walk) return { kind: 'walk', words: `a walk: ${tree.marker.walk}${tree.marker.subject ? ` of ${tree.marker.subject}` : ''}` };
  if (claim) return { kind: 'claim', claim };
  const lane = (Array.isArray(state.lanes) ? state.lanes : []).find(
    (one) => one.session?.paneAlive === true && pathKey(one.session.dir) === path,
  );
  if (lane) return { kind: 'lane', lane: lane.id, ticket: lane.session.ticket ?? null, words: `the session of ${lane.id}` };
  return null;
}

function filingOf(state, tree, owner) {
  if (!tree || tree.main || tree.missing || (owner && owner.kind !== 'board')) return null;
  const board = owner?.kind === 'board';
  const root = baseOf(state.board?.root);
  const name = baseOf(tree.path);
  const slug = root && name.startsWith(`${root}-board-`) ? name.slice(root.length + '-board-'.length) : null;
  if (!board && !slug && !TASKS_BRANCH.test(tree.branch ?? '')) return null;
  const named = tree.ahead === 0 ? null : subjectTicket(tree.lastCommit?.subject);
  const machine = state.machine ?? null;
  const queue = Array.isArray(state.coordination?.queue) ? state.coordination.queue : [];
  const index = queue.findIndex((entry) => {
    if (machine && hostOf(entry.lane) !== null && hostOf(entry.lane) !== machine) return false;
    const worker = workerOf(entry.lane);
    if (board) return Boolean(state.board?.lane) && worker === state.board.lane;
    if (slug && worker.startsWith('session-') && worker.endsWith(`-${slug}`)) return true;
    return Boolean(named) && worker.startsWith('session-') && entry.ticket === named;
  });
  const line = index >= 0 ? queue[index] : null;
  const ticket = (line && !line.ticketless ? line.ticket : named) ?? null;
  const landed = !line && !tree.branch && Boolean(ticket && state.tickets?.[ticket]);
  return { ticket, position: line ? index + 1 : null, lane: line?.lane ?? null, landed };
}

function filingVerdict(row, now) {
  const { tree, filing } = row;
  const what = filing.ticket ? `files ${filing.ticket}` : 'files a ticket';
  if (filing.position) return { orphan: false, reason: 'filing', state: `${what}: number ${filing.position} in the merge queue` };
  if (tree.unpushed > 0 && !filing.landed) return { orphan: false, reason: 'filing', state: `${what}: its board commit is not pushed yet` };
  const last = at(tree.lastCommit?.at);
  if (last !== null && now - last < FILING_IDLE_MS) {
    return { orphan: false, reason: 'filing', state: filing.landed ? `${what}, which is on ${baseName()}: idle, last commit under 24 h ago` : `${what}: idle, last commit under 24 h ago` };
  }
  return null;
}

const processWords = (users) => `${counted(users.length, 'process', 'processes')} of this machine work${users.length === 1 ? 's' : ''} in it`;

function folderVerdict(row, { claimsRead }) {
  const { owner, folder } = row;
  const forgotten = 'a folder git no longer knows as a worktree';
  if (owner?.kind === 'claim') {
    return { orphan: true, reason: 'folder-claimed', state: `${forgotten}, of a claimed ticket; shown only: hand the claim back from its lane`, keep: true };
  }
  if (owner) return { orphan: false, reason: 'in-use', state: `${forgotten}, in use by ${owner.words}` };
  if (!claimsRead) return { orphan: false, reason: 'not-read', state: 'the claims are not read yet', broken: true };
  if (folder.users == null) return { orphan: false, reason: 'not-read', state: 'the processes of this machine cannot be read', broken: true };
  if (folder.users.length) return { orphan: false, reason: 'in-use', state: `${forgotten}; ${processWords(folder.users)}` };
  return { orphan: true, reason: 'folder', state: forgotten };
}

function verdictOf(row, now, { claimsRead, name }) {
  const { owner, tree, instance } = row;
  if (row.folder) return folderVerdict(row, { claimsRead });
  const scratch = Boolean(tree?.marker?.lane && !tree.marker.ticket && !tree.marker.walk);
  const sandboxed = (running) => (running ? COMPLETE : NO_SANDBOX);
  if (owner?.kind === 'main') {
    const held = tree.pull?.line ? `${tree.pull.line.replace(/^\[main\] /, '')} -- nothing is removed` : null;
    return { orphan: false, reason: 'owned', state: `${sandboxed(instance?.running || tree.instance)}${held ? `; ${held}` : ''}`, ...(held ? { broken: true } : {}) };
  }
  if (owner?.kind === 'master-run') {
    return owner.running
      ? { orphan: false, reason: 'owned', state: 'a master run works in it' }
      : { orphan: false, reason: 'owned', state: 'idle between master runs', stoppable: true };
  }
  if (owner?.kind === 'claim') {
    if (!tree) return { orphan: true, reason: 'claim', state: 'a claim whose worktree is gone; shown only: hand the claim back from its lane', keep: true };
    if (tree.missing) return { orphan: false, reason: 'claim-gone', state: 'a claim whose worktree folder is gone', broken: true };
    return { orphan: false, reason: 'owned', state: sandboxed(instance?.running) };
  }
  if (owner) return { orphan: false, reason: 'owned', state: sandboxed(instance?.running) };
  if (row.parent) {
    const of = name((row.parent.tree ?? row.parent.folder).path);
    if (row.parent.keep) return { orphan: false, reason: 'second', state: `a second sandbox of ${of}, which is shown only` };
    return row.parent.orphan && !row.parent.unsaved
      ? { orphan: true, reason: 'second', state: 'a second sandbox of the same folder' }
      : { orphan: false, reason: 'second', state: `a second sandbox of ${of}, which ${row.parent.orphan ? 'holds unsaved work' : 'is in use'}` };
  }
  if (!claimsRead) return { orphan: false, reason: 'not-read', state: 'the claims are not read yet', broken: true };
  if (!tree) {
    return instance?.rootExists
      ? { orphan: false, reason: 'sandbox-of-folder', state: 'a sandbox of a folder that is no worktree here', broken: true }
      : { orphan: true, reason: 'sandbox', state: 'a sandbox without worktree: its folder is gone' };
  }
  if (tree.missing) return { orphan: true, reason: 'gone', state: 'git still lists it, but its folder is gone', recordOnly: true };
  if (tree.error) return { orphan: false, reason: 'not-read', state: 'git cannot read it', broken: true };
  if (row.nested) return { orphan: false, reason: 'nested', state: `it holds the worktree ${name(row.nested)} inside it`, broken: true };
  const filing = row.filing ? filingVerdict(row, now) : null;
  if (filing) return filing;
  if (tree.users == null) return { orphan: false, reason: 'not-read', state: 'the processes of this machine cannot be read', broken: true };
  if (tree.users.length) return { orphan: false, reason: 'in-use', state: `no claim and no lane owns it, but ${processWords(tree.users)}` };
  if (scratch) {
    const last = Math.max(at(tree.marker.at) ?? 0, at(instance?.startedAt) ?? 0);
    if (now - last < SCRATCH_IDLE_MS) return { orphan: false, reason: 'scratch', state: 'a lane’s scratch worktree, used within 24 h' };
    return { orphan: true, reason: 'scratch', state: 'a lane’s scratch worktree, unused for 24 h' };
  }
  if (row.filing) {
    return {
      orphan: true,
      reason: 'filed',
      state: row.filing.landed ? `a worktree that filed ${row.filing.ticket}, which is on ${baseName()}, idle for 24 h` : 'a worktree that filed a ticket, idle for 24 h',
    };
  }
  return { orphan: true, reason: 'unowned', state: 'no claim and no lane owns it' };
}

const OWNER_GROUPS = { main: 'main', 'master-run': 'master-run', board: 'filing', claim: 'work', lane: 'work', walk: 'work' };

function groupOf(row) {
  if (row.orphan) return 'leftovers';
  if (row.parent) return row.parent.group;
  if (row.owner) return OWNER_GROUPS[row.owner.kind] ?? 'leftovers';
  return row.filing ? 'filing' : 'leftovers';
}

function unsavedOf(tree) {
  if (!tree || tree.missing) return null;
  const parts = [];
  if (tree.changed) parts.push(counted(tree.changed, 'changed file'));
  if (tree.unpushed) parts.push(`${counted(tree.unpushed, 'commit')} not pushed`);
  if (tree.changed === null || tree.changed === undefined || tree.unpushed === null || tree.unpushed === undefined || tree.error) {
    parts.push('what it holds cannot be read');
  }
  return parts.length ? parts.join(', ') : null;
}

function actionsOf(row, verdict, name) {
  const actions = [];
  const why = [];
  const { tree, instance } = row;
  const hasInstance = Boolean(instance && (instance.total > 0 || instance.volumes > 0));
  const unsaved = unsavedOf(tree);
  if (verdict.orphan) {
    if (row.folder) {
      if (row.folder.registered) {
        why.push(`the sandbox records still name it; ending ${row.ticket ?? 'its ticket'} removes it with its sandbox`);
      } else if (row.nested) why.push(`the worktree ${name(row.nested)} lies inside it`);
      else if (hasInstance || row.held) why.push('a sandbox of it is there; Remove sandbox first, so its data goes with it');
      else actions.push('folder-remove');
      if (hasInstance) actions.push('instance-remove');
      return { actions, why, unsaved };
    }
    if (tree && !tree.missing) {
      if (unsaved) why.push(`it holds unsaved work: ${unsaved}; nothing removes it`);
      else actions.push('work-remove');
    }
    if (instance?.total > 0 && !row.parent?.folder) actions.push('instance-stop');
    if (hasInstance && !unsaved) actions.push('instance-remove');
  } else if (verdict.stoppable && instance?.total > 0) actions.push('instance-stop');
  return { actions, why, unsaved };
}

const notLeftover = (state) => `it is not a leftover: ${state === COMPLETE ? 'its claim, worktree and sandbox are all in place' : state}`;

export function workRows(state, now = Date.now()) {
  if (!Array.isArray(state?.worktrees)) return null;
  const machine = state.machine ?? null;
  const claimsRead = Array.isArray(state.coordination?.claims);
  const claims = (state.coordination?.claims ?? []).filter((claim) => !machine || hostOf(claim.lane) === machine);
  const list = state.resources?.instances?.list ?? [];
  const used = new Set();
  const name = (path) => folderName(state, path);
  const finish = (row) => {
    const verdict = verdictOf(row, now, { claimsRead, name });
    const { actions, why, unsaved } = verdict.keep ? { actions: [], why: [], unsaved: null } : actionsOf(row, verdict, name);
    Object.assign(row, {
      orphan: verdict.orphan,
      broken: Boolean(verdict.broken),
      recordOnly: Boolean(verdict.recordOnly),
      keep: Boolean(verdict.keep),
      reason: verdict.reason ?? null,
      state: unsaved && verdict.orphan ? `${verdict.state}; it holds unsaved work` : verdict.state,
      unsaved,
      actions,
      why: why.length ? why.join('; ') : verdict.keep ? verdict.state : verdict.orphan ? null : notLeftover(verdict.state),
    });
    return Object.assign(row, { group: groupOf(row) });
  };
  const rows = state.worktrees.map((tree) => {
    const claim =
      tree.main
        ? null
        : (claims.find((one) => (tree.branch && branchOf(one.branch) === tree.branch) || (tree.marker?.ticket && one.id === tree.marker.ticket)) ?? null);
    const instance =
      (tree.project ? list.find((one) => one.project === tree.project) : null) ??
      list.find((one) => !used.has(one.project) && pathKey(one.root) === pathKey(tree.path)) ??
      null;
    if (instance) used.add(instance.project);
    if (claim) used.add(`claim:${claim.id}`);
    const nested = state.worktrees.find((other) => other !== tree && pathKey(other.path).startsWith(`${pathKey(tree.path)}/`))?.path ?? null;
    const owner = ownerOf(state, tree, claim);
    return finish({ key: `worktree:${tree.path}`, tree, instance, claim, nested, owner, filing: filingOf(state, tree, owner) });
  });
  const listed = new Set(state.worktrees.map((tree) => pathKey(tree.path)));
  const masterRun = state.masterRun?.path ? pathKey(state.masterRun.path) : null;
  const ids = new Map(Object.keys(state.tickets ?? {}).map((id) => [id.toLowerCase(), id]));
  for (const folder of Array.isArray(state.orphanFolders) ? state.orphanFolders : []) {
    const path = pathKey(folder.path);
    if (!path || listed.has(path) || path === masterRun) continue;
    const ticket = folder.ticket ? (ids.get(folder.ticket) ?? null) : null;
    const claim = folder.ticket ? (claims.find((one) => one.id.toLowerCase() === folder.ticket) ?? null) : null;
    const instance = list.find((one) => !used.has(one.project) && pathKey(one.root) === path) ?? null;
    if (instance) used.add(instance.project);
    if (claim) used.add(`claim:${claim.id}`);
    const nested = state.worktrees.find((tree) => pathKey(tree.path).startsWith(`${path}/`))?.path ?? null;
    const held = list.some((one) => pathKey(one.root) === path && (one.total > 0 || one.volumes > 0));
    rows.push(
      finish({ key: `folder:${folder.path}`, tree: null, folder, ticket: claim?.id ?? ticket, instance, claim, nested, held, owner: ownerOf(state, { path: folder.path }, claim) }),
    );
  }
  for (const instance of list) {
    if (used.has(instance.project)) continue;
    const parent =
      rows.find(
        (row) =>
          (row.tree && !row.tree.missing && pathKey(row.tree.path) === pathKey(instance.root)) || (row.folder && pathKey(row.folder.path) === pathKey(instance.root)),
      ) ?? null;
    const owner = state.masterRun && pathKey(state.masterRun.path) === pathKey(instance.root) ? ownerOf(state, { path: instance.root }, null) : null;
    rows.push(finish({ key: `instance:${instance.project}`, tree: null, instance, claim: null, owner, parent }));
  }
  for (const claim of claims) {
    if (used.has(`claim:${claim.id}`)) continue;
    rows.push(finish({ key: `claim:${claim.id}`, tree: null, instance: null, claim, owner: { kind: 'claim', claim } }));
  }
  const rank = (row) => (row.orphan ? 0 : row.broken ? 1 : row.tree?.main ? 2 : 3);
  const place = (row) => String(row.tree?.path ?? row.folder?.path ?? row.instance?.root ?? row.key);
  return rows.map(({ parent: _parent, nested: _nested, ...row }) => row).sort((a, b) => rank(a) - rank(b) || place(a).localeCompare(place(b)));
}

export function workRowOf(state, verb, target, now = Date.now()) {
  const rows = workRows(state, now);
  if (!rows) return { rows: null, row: null };
  const row =
    verb === 'work-remove'
      ? rows.find((one) => one.tree && pathKey(one.tree.path) === pathKey(target.worktree))
      : verb === 'folder-remove'
        ? rows.find((one) => one.folder && pathKey(one.folder.path) === pathKey(target.folder))
        : rows.find((one) => one.instance?.project === target.project);
  return { rows, row: row ?? null };
}
