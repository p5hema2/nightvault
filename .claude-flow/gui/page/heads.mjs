// managed by the flow -- an update replaces this file
import { decisions, planSummary } from './plan-view.mjs';

const count = (n, one, many) => (n === 1 ? one : many);

export function planChips(state) {
  const { needsInput, uat, noPool } = decisions(state);
  const chips = [];
  if (needsInput.n) {
    chips.push({
      key: 'needs-input',
      n: needsInput.n,
      icon: 'help',
      tone: 'attn',
      words: count(needsInput.n, 'needs input', 'need input'),
      jump: 'tab:needs-input',
      label: `Open the Needs input tab: ${needsInput.n} ${count(needsInput.n, 'ticket needs', 'tickets need')} input`,
    });
  }
  if (uat.n) {
    chips.push({ key: 'uat', n: uat.n, icon: 'uat', tone: 'idle', words: 'at UAT', jump: 'tab:uat', label: `Open the UAT tab: ${uat.n} ${count(uat.n, 'ticket', 'tickets')} at UAT` });
  }
  if (noPool.tickets) {
    chips.push({
      key: 'no-pool',
      n: noPool.tickets,
      icon: 'attn',
      tone: 'attn',
      words: count(noPool.tickets, 'ticket in no pool', 'tickets in no pool'),
      quick: 'no-pool',
      label: `Show the ${noPool.tickets} ${count(noPool.tickets, 'ticket', 'tickets')} in no pool`,
    });
  }
  return chips;
}

export function planFoldLine(state) {
  if (!Array.isArray(state?.plan)) return null;
  const summary = planSummary(state);
  return { pct: summary.pct, work: summary.wipCount ? `${summary.wipCount.toLocaleString('en')} in work` : 'nothing in work' };
}
