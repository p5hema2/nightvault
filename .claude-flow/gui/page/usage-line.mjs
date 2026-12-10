// managed by the flow -- an update replaces this file
import { LIMITS_FILE_WORDS } from './words.mjs';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const lineOf = (usage) =>
  isNum(usage?.rule?.limit) ? usage.rule.limit : isNum(usage?.weekLine?.line) ? usage.weekLine.line : isNum(usage?.reserve) ? 100 - usage.reserve : 90;

export const fiveLineOf = (usage) => (isNum(usage?.rule?.fiveLimit) ? usage.rule.fiveLimit : isNum(usage?.reserve) ? 100 - usage.reserve : lineOf(usage));

export const lineSource = (usage) => (usage?.weekLine ? (usage.weekLine.from === 'local' ? LIMITS_FILE_WORDS : 'default') : null);
