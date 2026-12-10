// managed by the flow -- an update replaces this file
export const whoOf = (state) => state?.coordination?.who ?? null;

export const claimOf = (state, ticket) => whoOf(state)?.byTicket?.[ticket] ?? null;

export function claimChipOf(state, ticket) {
  const row = claimOf(state, ticket);
  return row ? { text: row.person, title: row.tip, row } : null;
}

export function claimsReadWords(state) {
  const remote = state?.refreshed?.remote;
  if (!claimsReadNote(state)) return null;
  return remote.lastOk
    ? [' The coordination branch is out of reach: read ', { ago: remote.lastOk }, '.']
    : [' The coordination branch is out of reach: read from the last local copy.'];
}

export function claimsReadNote(state) {
  const remote = state?.refreshed?.remote;
  if (!remote || remote.stale !== true || remote.ok !== false) return null;
  return remote.lastOk
    ? ['The coordination branch is out of reach: these claims were read ', { ago: remote.lastOk }, '.']
    : ['The coordination branch is out of reach: these claims come from the last local copy.'];
}
