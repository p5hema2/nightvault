// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';

import { DEFAULT_MODE, DELIVERED_STATUSES, MODES, bandOf, modeOf } from '../lib/board-vocabulary.mjs';
import { baseRef } from '../lib/base-branch.mjs';
import { readFlowSession } from '../lib/flow-config.mjs';
import { TICKETS_PATH, TICKET_PATH_PATTERN } from '../lib/read-tickets.mjs';
import { costOf, estimateOf, fieldsOf, git, readBlobs, rowsOf, sessionLevelOf, tokensText, UNIT } from './usage.mjs';

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const latest = (rows) => rows.map((row) => String(row.to ?? '')).filter(Boolean).sort().at(-1) ?? null;

/**
 * The mode a landed ticket ran at: the effort its main session's runs recorded in the Agent Breakdown (the one with the
 * most calls), else what the lane would pass for it (its `mode`, else `session.effort` of config.project.yaml), else the board
 * vocabulary's default; a `mode` the vocabulary does not know is kept as written.
 */
function modeOfRun(rows, fields, session) {
  const calls = new Map();
  for (const row of rows) {
    if (row.agent === 'main' && MODES.includes(row.effort)) calls.set(row.effort, (calls.get(row.effort) ?? 0) + (row.calls ?? 0));
  }
  const recorded = [...calls].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (recorded) return recorded;
  if (fields.mode !== undefined && modeOf(fields.mode) === null) return String(fields.mode);
  return sessionLevelOf({ modeText: fields.mode ?? null }, session).effort ?? DEFAULT_MODE;
}

export function outcomeOf({ id, fields, rows }, { cost = costOf, session = null } = {}) {
  const estimate = estimateOf(fields.estimate);
  const actual = rows.length ? cost(rows) : 0;
  const to = latest(rows);
  const ratio = estimate !== null && actual > 0 ? actual / estimate : null;
  return {
    id,
    estimate,
    actual,
    ratio,
    actualBand: actual > 0 ? bandOf(actual) : null,
    estimateBand: estimate !== null ? bandOf(estimate) : null,
    within: estimate !== null && actual > 0 ? bandOf(actual) === bandOf(estimate) : null,
    mode: modeOfRun(rows, fields, session),
    month: to ? to.slice(0, 7) : null,
    to,
  };
}

export function landedOutcomes(texts, options) {
  const outcomes = [];
  for (const { id, text } of texts) {
    const fields = fieldsOf(text);
    if (!DELIVERED_STATUSES.includes(fields.status)) continue;
    outcomes.push(outcomeOf({ id, fields, rows: rowsOf(text) }, options));
  }
  return outcomes;
}

function accuracy(group) {
  const rated = group.filter((outcome) => outcome.ratio !== null);
  return {
    count: rated.length,
    median: median(rated.map((outcome) => outcome.ratio)),
    within: rated.length ? rated.filter((outcome) => outcome.within).length / rated.length : null,
  };
}

function grouped(outcomes, keyOf) {
  const groups = new Map();
  for (const outcome of outcomes) {
    const key = keyOf(outcome);
    if (key === null) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(outcome);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, group]) => ({ key, ...accuracy(group) }))
    .filter((row) => row.count > 0);
}

export function controlReport(outcomes) {
  const estimated = outcomes.filter((outcome) => outcome.estimate !== null);
  return {
    unit: UNIT,
    landed: outcomes.length,
    withoutEstimate: outcomes.length - estimated.length,
    tickets: estimated.sort((a, b) => String(a.to ?? '').localeCompare(String(b.to ?? ''))),
    overall: accuracy(outcomes),
    byMonth: grouped(outcomes, (outcome) => outcome.month),
    byMode: grouped(outcomes, (outcome) => outcome.mode),
  };
}

export function loadLanded(root, ref = baseRef(root)) {
  const paths = git(root, ['ls-tree', '-r', '--name-only', ref, '--', TICKETS_PATH])
    .split('\n')
    .map((path) => ({ path, match: TICKET_PATH_PATTERN.exec(path) }))
    .filter(({ match }) => match);
  const blobs = readBlobs(
    root,
    paths.map(({ path }) => `${ref}:${path}`),
  );
  return paths
    .map(({ path, match }) => ({ id: match[1], text: blobs.get(`${ref}:${path}`) }))
    .filter(({ text }) => text !== undefined);
}

export const landedReport = (root, options = {}) => controlReport(landedOutcomes(loadLanded(root), { session: readFlowSession(root), ...options }));

export const NO_HISTORY =
  '  no landed ticket yet: estimate from the starting values of rules/flow/2-tickets/03-estimate.md ("Starting values"), or from another project\'s report, worker.mjs usage --report-of <its checkout>, and name which';

const gitOut = (dir, args) => {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return run.error || run.status !== 0 ? null : run.stdout.trim() || null;
};

export const checkoutRootOf = (dir) => gitOut(dir, ['rev-parse', '--show-toplevel']);

export function reportRefOf(root) {
  const ref = baseRef(root);
  return { ref, exists: gitOut(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null };
}

const ratioText = (ratio) => (ratio === null ? '—' : ratio.toFixed(2));
const shareText = (share) => (share === null ? '—' : `${Math.round(share * 100)} %`);

export function describeReport(report) {
  const lines = [
    `Control report -- estimate against actual, in ${report.unit} (weighted tokens); it gates nothing`,
    `  landed tickets ${report.landed}, with an estimate ${report.landed - report.withoutEstimate}, without estimate ${report.withoutEstimate} (counted, not listed)`,
  ];
  if (!report.landed) lines.push(NO_HISTORY);
  if (report.tickets.length) {
    lines.push('', `| Ticket | Estimate (${report.unit}) | Actual (${report.unit}) | Ratio | Estimate band | Actual band | Month |`);
    lines.push('| --- | ---: | ---: | ---: | --- | --- | --- |');
    for (const t of report.tickets) {
      lines.push(
        `| ${t.id} | ${tokensText(t.estimate)} | ${t.actual ? tokensText(t.actual) : '—'} | ${ratioText(t.ratio)} | ${t.estimateBand ?? '—'} | ${t.actualBand ?? '—'} | ${t.month ?? '—'} |`,
      );
    }
  }
  const table = (title, rows) => {
    lines.push('', `| ${title} | Tickets | Median ratio | Actual in the band of the estimate |`, '| --- | ---: | ---: | ---: |');
    for (const row of rows) lines.push(`| ${row.key} | ${row.count} | ${ratioText(row.median)} | ${shareText(row.within)} |`);
    if (!rows.length) lines.push('| — | 0 | — | — |');
  };
  lines.push('');
  lines.push(`  overall: ${report.overall.count} tickets, median ratio ${ratioText(report.overall.median)}, in band ${shareText(report.overall.within)}`);
  table('Month', report.byMonth);
  table('Mode', report.byMode);
  return lines;
}
