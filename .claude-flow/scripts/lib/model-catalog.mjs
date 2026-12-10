#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Prices tokens in W, the flow's weighted token, from the model catalog of the installed Claude Code binary.
 * usage.mjs imports it, and worker.mjs through usage.mjs; run alone, it prints the rate table.
 *
 * A token weighs its list price per model and kind (input, output, cache write 5 min and 1 h, cache read),
 * divided by BASE_RATE (4 USD per Mtok, Opus 5.5 input = 1 W) and by CALIBRATION, the catalog / former factor
 * that --calibrate measures, so finished tickets total what formerWeight gives. UNIT_NOTE states the unit.
 * - A model name matches a catalog id with an optional -YYYYMMDD or -latest suffix, in any case; a trailing [...]
 *   is dropped.
 * - A call in fast mode (extras.speed 'fast') takes its model's fast rates. A catalog model without them takes
 *   its standard rates where the build does so, otherwise the build's fast rate for other models.
 * - A model with no catalog entry takes 5 / 25 USD per Mtok input and output; in fast mode, the build's fast
 *   rate for other models.
 * - A long-prompt rate applies per call whose prompt tokens (input, cache read, cache writes) pass its
 *   threshold. Agent Breakdown rows are sums of calls, so they take the base rate.
 * - catalogNotes() names each unknown model but <synthetic>, each model priced at the base rate for that
 *   reason, and the fallback warning; worker.mjs usage prints them.
 *
 * The catalog is read from the binary once per Claude Code version and kept as model-catalog.json in the main
 * checkout's runtime folder, written and read through its schema model-catalog (lib/typed.mjs); a kept catalog of
 * another version or reader, or one that does not match (said on stderr), is read again. When the version cannot be
 * read, the built-in table holds and nothing is kept; when the binary's catalog cannot be read, the built-in table
 * holds and is kept for that version; when only the fast-mode rates cannot be read, the binary's catalog holds with
 * the built-in fast rates. Each of the three sets the warning.
 *
 *   node .claude-flow/scripts/lib/model-catalog.mjs [--calibrate]
 *
 *   (no flag)    prints the source, the rates in USD per Mtok and, on a fallback, a WARNING line.
 *   --calibrate  also prints the catalog / former factor over the tickets at uat or done that have an
 *                Agent Breakdown, from this checkout's tickets folder, else the main checkout's.
 *
 * Exits 0: a catalog it cannot read falls back, it does not fail. With --calibrate, outside a git checkout or
 * without a tickets folder it ends on an uncaught error, exit 1.
 */
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readBreakdown } from './agent-breakdown.mjs';
import { readFrontmatter, ticketsDirOf } from './read-tickets.mjs';
import { runtimeOf } from './runtime.mjs';
import { mainCheckoutRoot } from './slots.mjs';
import { TypedError, readTypedOr, writeTyped } from './typed.mjs';

export const BASE_RATE = 4;
export const CALIBRATION = 0.666429;
export const CALIBRATION_TICKETS = 1049;
export const UNIT_NOTE = `W (catalog list price, Opus 5.5 input = 1, ÷ ${CALIBRATION} calibrated on ${CALIBRATION_TICKETS} finished tickets)`;

const STRING_FIELDS = { input: 'input', output: 'output', cache_write_5m: 'cacheWrite5m', cache_write_1h: 'cacheWrite1h', cache_read: 'cacheRead' };

const tier = (input, output, cacheRead, long) => ({
  input,
  output,
  cacheWrite5m: input * 1.25,
  cacheWrite1h: input * 2,
  cacheRead,
  ...(long ? { longPrompt: long } : {}),
});

export const BUILT_IN = {
  version: 'built-in',
  tiers: {
    haiku_35: tier(0.8, 4, 0.08),
    haiku_45: tier(1, 5, 0.1),
    haiku_55: tier(0.1, 0.5, 0.01, { abovePromptTokens: 1e5, ...tier(0.5, 2.5, 0.05) }),
    tier_2_10: tier(2, 10, 0.2),
    tier_2_10_cache_read_0_10: tier(2, 10, 0.1),
    tier_3_15: tier(3, 15, 0.3),
    tier_5_25: tier(5, 25, 0.5),
    tier_15_75: tier(15, 75, 1.5),
    tier_10_50: tier(10, 50, 1),
    tier_10_50_cache_read_0_25: tier(10, 50, 0.25),
    tier_4_20_cache_read_0_20: tier(4, 20, 0.2),
    tier_8_40_cache_read_0_20: tier(8, 40, 0.2),
  },
  models: [
    ['claude-3-5-haiku', 'haiku_35'],
    ['claude-haiku-4-5', 'haiku_45'],
    ['claude-haiku-5-5', 'haiku_55'],
    ['claude-3-5-sonnet', 'tier_3_15'],
    ['claude-3-7-sonnet', 'tier_3_15'],
    ['claude-sonnet-4-0', 'tier_3_15'],
    ['claude-sonnet-4-5', 'tier_3_15'],
    ['claude-sonnet-4-6', 'tier_3_15'],
    ['claude-sonnet-5', 'tier_2_10'],
    ['claude-sonnet-5-5', 'tier_2_10_cache_read_0_10'],
    ['claude-opus-4-0', 'tier_15_75'],
    ['claude-opus-4-1', 'tier_15_75'],
    ['claude-opus-4-5', 'tier_5_25'],
    ['claude-opus-4-6', 'tier_5_25'],
    ['claude-opus-4-7', 'tier_5_25'],
    ['claude-opus-4-8', 'tier_5_25'],
    ['claude-opus-5', 'tier_5_25'],
    ['claude-opus-5-5', 'tier_4_20_cache_read_0_20'],
    ['claude-fable-5', 'tier_10_50'],
    ['claude-fable-5-1', 'tier_10_50_cache_read_0_25'],
    ['claude-fable-5-2', 'tier_8_40_cache_read_0_20'],
    ['claude-mythos-5', 'tier_10_50'],
    ['claude-mythos-5-1', 'tier_10_50_cache_read_0_25'],
    ['claude-mythos-5-2', 'tier_8_40_cache_read_0_20'],
  ].map(([id, pricing]) => ({ id, firstParty: id, tier: pricing })),
  fast: {
    default: tier(30, 150, 3),
    byModel: {
      'claude-fable-5-2': tier(16, 80, 0.4),
      'claude-mythos-5-2': tier(16, 80, 0.4),
      'claude-opus-5-5': tier(8, 40, 0.4),
      'claude-opus-4-8': tier(10, 50, 1),
      'claude-opus-5': tier(10, 50, 1),
      'claude-opus-4-6': tier(30, 150, 3),
      'claude-opus-4-7': tier(30, 150, 3),
    },
    others: 'standard',
  },
  unknown: tier(5, 25, 0.5),
};


const READER = 3;
const CATALOG_ANCHORS = ['{"//":"Hand-maintained baked-in model catalog', 'pricing_tiers:{tier_'];
const FAST_ANCHOR = 'inputTokens:5,outputTokens:25,';
const CHUNK = 64 * 1024 * 1024;
const OVERLAP = 64 * 1024;

function scan(path, needles, window) {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const found = new Map();
    const buf = Buffer.alloc(CHUNK + OVERLAP);
    const wanted = needles.map((n) => Buffer.from(n));
    for (let at = 0; at < size; at += CHUNK) {
      const n = readSync(fd, buf, 0, CHUNK + OVERLAP, at);
      const view = buf.subarray(0, n);
      wanted.forEach((needle, i) => {
        if (found.has(i)) return;
        const k = view.indexOf(needle);
        if (k >= 0 && k < CHUNK) found.set(i, view.subarray(Math.max(0, k - 2000), k + window).toString('latin1'));
      });
      if (found.size === wanted.length) break;
    }
    return needles.map((needle, i) => {
      const text = found.get(i);
      return text === undefined ? null : { text, at: text.indexOf(needle) };
    });
  } finally {
    closeSync(fd);
  }
}

export function literalToJson(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '"') {
      let j = i + 1;
      while (source[j] !== '"') j += source[j] === '\\' ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (c === '!' && (source[i + 1] === '0' || source[i + 1] === '1')) {
      out += source[i + 1] === '0' ? 'true' : 'false';
      i += 2;
    } else if (/[\d.-]/.test(c)) {
      const number = /^-?[\d.]+(?:e[+-]?\d+)?/.exec(source.slice(i))[0];
      out += number;
      i += number.length;
    } else if (/[A-Za-z_$]/.test(c)) {
      const word = /^[\w$]+/.exec(source.slice(i))[0];
      i += word.length;
      if (source[i] === ':') out += `"${word}"`;
      else if (['true', 'false', 'null'].includes(word)) out += word;
      else throw new Error(`unexpected word ${word} in the catalog literal`);
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function balanced(text, start) {
  let depth = 0;
  let quoted = false;
  for (let j = start; j < text.length; j++) {
    const c = text[j];
    if (quoted) {
      if (c === '\\') j++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(start, j + 1);
  }
  throw new Error('the catalog literal is not closed');
}

const ratesOf = (raw) => {
  const rates = {};
  for (const [from, to] of Object.entries(STRING_FIELDS)) {
    if (typeof raw[from] !== 'number') throw new Error(`a pricing tier has no ${from}`);
    rates[to] = raw[from];
  }
  if (raw.long_prompt) rates.longPrompt = { abovePromptTokens: raw.long_prompt.above_prompt_tokens, ...ratesOf(raw.long_prompt) };
  return rates;
};

export function parseCatalog(text) {
  const anchor = CATALOG_ANCHORS.map((a) => text.indexOf(a)).find((k) => k >= 0);
  if (anchor === undefined) throw new Error('no model catalog in the text');
  const start = text.startsWith('{"//"', anchor) ? anchor : text.lastIndexOf('{"//":', anchor);
  if (start < 0) throw new Error('the start of the model catalog is not found');
  const raw = JSON.parse(literalToJson(balanced(text, start)));
  if (!raw.pricing_tiers || !Array.isArray(raw.models)) throw new Error('the catalog has no pricing_tiers or models');
  const tiers = Object.fromEntries(Object.entries(raw.pricing_tiers).map(([name, one]) => [name, ratesOf(one)]));
  const models = raw.models.map((m) => {
    if (!tiers[m.pricing]) throw new Error(`model ${m.id} names the unknown tier ${m.pricing}`);
    return { id: m.id, firstParty: m.provider_ids?.first_party ?? m.id, tier: m.pricing };
  });
  return { tiers, models };
}

export function parseFast(text) {
  const objects = {};
  for (const m of text.matchAll(/([\w$]+)=\{inputTokens:([\d.]+),outputTokens:([\d.]+),promptCacheWriteTokens:([\d.]+),promptCacheWrite1hTokens:([\d.]+),promptCacheReadTokens:([\d.]+)/g)) {
    objects[m[1]] = {
      input: Number(m[2]),
      output: Number(m[3]),
      cacheWrite5m: Number(m[4]),
      cacheWrite1h: Number(m[5]),
      cacheRead: Number(m[6]),
    };
  }
  const gated = /function [\w$]+\(e\)\{if\(![\w$]+\(\)\)return [^;]+;((?:if\(e===[^;]+;)+)return ([\w$]+)\}/.exec(text);
  const bare = gated ? null : /function [\w$]+\(e\)\{((?:if\(e===[^;]+;)+)return\}/.exec(text);
  if (!gated && !bare) throw new Error('the fast-mode price function is not found');
  const fallback = gated ? gated[2] : /\(e,"fast",[\w$]+\)\?\?([\w$]+)\}/.exec(text)?.[1];
  if (!fallback) throw new Error('the fast-mode rates of the other models are not found');
  const byModel = {};
  for (const clause of (gated ?? bare)[1].match(/if\(e===[^;]+;/g)) {
    const m = /^if\(((?:e==="[^"]+"(?:\|\|)?)+)\)return ([\w$]+);$/.exec(clause);
    if (!m) throw new Error(`the fast-mode price function has a clause that names no model: ${clause.slice(0, 80)}`);
    if (!objects[m[2]]) throw new Error(`the fast-mode rates ${m[2]} are not found`);
    for (const id of m[1].matchAll(/e==="([^"]+)"/g)) byModel[id[1]] = objects[m[2]];
  }
  if (!objects[fallback]) throw new Error(`the fast-mode rates ${fallback} are not found`);
  return { default: objects[fallback], byModel, ...(bare ? { others: 'standard' } : {}) };
}

function unknownRates(tiers) {
  return tiers.tier_5_25 ?? BUILT_IN.unknown;
}

export function readBinary(binary) {
  const cat = scan(binary, [CATALOG_ANCHORS[0]], 24000)[0] ?? scan(binary, [CATALOG_ANCHORS[1]], 24000)[0];
  const fast = scan(binary, [FAST_ANCHOR], 12000)[0];
  if (!cat) throw new Error(`no model catalog found in ${binary}`);
  const parsed = parseCatalog(cat.text);
  const read = { ...parsed, unknown: unknownRates(parsed.tiers) };
  try {
    if (!fast) throw new Error('the fast-mode rates are not found');
    return { ...read, fast: parseFast(fast.text) };
  } catch (error) {
    return { ...read, fast: BUILT_IN.fast, fastProblem: error.message };
  }
}


export function installedVersion(env = process.env) {
  const link = join(env.HOME || homedir(), '.local', 'bin', 'claude');
  try {
    const target = realpathSync(link);
    if (/^\d+\.\d+\.\d+/.test(basename(target))) return { version: basename(target), binary: target };
  } catch {
  }
  const run = spawnSync('claude', ['--version'], { encoding: 'utf8', env });
  const version = /^(\d+\.\d+\.\d+)/.exec(run.stdout ?? '')?.[1];
  if (!version) return null;
  const binary = join(env.HOME || homedir(), '.local', 'share', 'claude', 'versions', version);
  return { version, binary: existsSync(binary) ? binary : null };
}

function defaultCacheDir() {
  try {
    return runtimeOf(mainCheckoutRoot(process.cwd()));
  } catch {
    return null;
  }
}

const cacheFile = (dir) => join(dir, 'model-catalog.json');
const CATALOG_SCHEMA = 'model-catalog';

function readCache(dir, version) {
  const kept = readTypedOr(cacheFile(dir), CATALOG_SCHEMA);
  return kept?.reader === READER && kept.version === version ? kept : null;
}

function writeCache(dir, catalog) {
  try {
    mkdirSync(dir, { recursive: true });
    writeTyped(cacheFile(dir), CATALOG_SCHEMA, { ...catalog, reader: READER });
  } catch (error) {
    if (error instanceof TypedError) process.stderr.write(`[flow] ${error.message}\n`);
  }
}

let current = null;
const unknown = new Set();

export function catalog({ reset = false, version, binary, cacheDir, env = process.env } = {}) {
  if (reset) current = null;
  if (current) return current;
  const dir = cacheDir === undefined ? defaultCacheDir() : cacheDir;
  const found = version ? { version, binary: binary ?? null } : installedVersion(env);
  let loaded;
  if (!found) {
    loaded = { ...BUILT_IN, source: 'built-in', warning: 'weights: the Claude Code version cannot be determined -- the built-in rate table is used' };
  } else {
    const cached = dir ? readCache(dir, found.version) : null;
    if (cached) loaded = { ...cached, source: cached.source === 'built-in' ? 'built-in' : 'cache' };
    else {
      try {
        if (!found.binary) throw new Error(`no binary of version ${found.version}`);
        const { fastProblem, ...read } = readBinary(found.binary);
        loaded = { version: found.version, ...read, source: 'binary' };
        if (fastProblem) {
          loaded.warning = `weights: the fast-mode rates of Claude Code ${found.version} cannot be read (${fastProblem}) -- its catalog is read, the built-in fast-mode rates are used`;
        }
        if (dir) writeCache(dir, loaded);
      } catch (error) {
        loaded = {
          ...BUILT_IN,
          source: 'built-in',
          warning: `weights: the model catalog of Claude Code ${found.version} cannot be read (${error.message}) -- the built-in rate table is used`,
        };
        if (dir) writeCache(dir, { ...loaded, version: found.version });
      }
    }
  }
  current = loaded;
  return loaded;
}


const DATED = /^(?:-\d{8}|-latest)?$/;

export function modelOf(name, cat = catalog()) {
  const bare = String(name ?? '').toLowerCase().replace(/\[.*\]$/, '').trim();
  if (!bare) return null;
  let best = null;
  for (const m of cat.models) {
    for (const id of new Set([m.id, m.firstParty])) {
      if (bare.startsWith(id) && DATED.test(bare.slice(id.length)) && (!best || id.length > best.length)) best = { model: m, length: id.length };
    }
  }
  return best?.model ?? null;
}

export function ratesOfModel(name, { fast = false } = {}, cat = catalog()) {
  const model = modelOf(name, cat);
  if (!model) {
    const label = String(name ?? '').trim() || '(no model)';
    if (label !== '<synthetic>') unknown.add(label);
    return fast ? cat.fast.default : cat.unknown;
  }
  if (fast) return cat.fast.byModel[model.id] ?? (cat.fast.others === 'standard' ? cat.tiers[model.tier] : cat.fast.default);
  return cat.tiers[model.tier];
}

const approximated = new Set();

export const unknownModels = () => [...unknown].sort();
export const approximateModels = () => [...approximated].sort();
export const resetUnknownModels = () => {
  unknown.clear();
  approximated.clear();
};

export function listWeight(tokens, model, options = {}, cat = catalog()) {
  const { input = 0, cacheWrite5m = 0, cacheWrite1h = 0, cacheRead = 0, output = 0 } = tokens;
  let r = ratesOfModel(model, options, cat);
  if (r.longPrompt) {
    if (options.aggregate) approximated.add(modelOf(model, cat)?.id ?? String(model ?? '').trim());
    else if (input + cacheRead + cacheWrite5m + cacheWrite1h > r.longPrompt.abovePromptTokens) r = r.longPrompt;
  }
  return (r.input * input + r.cacheWrite5m * cacheWrite5m + r.cacheWrite1h * cacheWrite1h + r.cacheRead * cacheRead + r.output * output) / BASE_RATE;
}

export function weighTokens(tokens, model, { fast, aggregate = false } = {}, cat = catalog(), calibration = CALIBRATION) {
  const isFast = fast ?? tokens.extras?.speed === 'fast';
  return listWeight(tokens, model, { fast: isFast, aggregate }, cat) / calibration;
}


const FORMER = { input: 1, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1, output: 5 };
const FORMER_FACTORS = [['haiku', 0.2], ['sonnet', 0.6], ['opus', 1]];

export function formerWeight({ input = 0, cacheWrite5m = 0, cacheWrite1h = 0, cacheRead = 0, output = 0 }, model) {
  const name = String(model ?? '').toLowerCase();
  const factor = FORMER_FACTORS.find(([family]) => name.includes(family))?.[1] ?? 1;
  return factor * (FORMER.input * input + FORMER.cacheWrite5m * cacheWrite5m + FORMER.cacheWrite1h * cacheWrite1h + FORMER.cacheRead * cacheRead + FORMER.output * output);
}

export const tokensOfRow = (row) => ({
  input: row.input,
  cacheWrite5m: row['cache-write-5m'],
  cacheWrite1h: row['cache-write-1h'],
  cacheRead: row['cache-read'],
  output: row.output,
});

export function calibrate(ticketsDir, cat = catalog()) {
  let former = 0;
  let listed = 0;
  let tickets = 0;
  for (const name of readdirSync(ticketsDir).sort()) {
    const file = join(ticketsDir, name, `${name}.md`);
    if (!existsSync(file)) continue;
    let fields;
    let rows;
    try {
      const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      fields = readFrontmatter(text, file).fields;
      if (!['uat', 'done'].includes(fields.status)) continue;
      rows = readBreakdown(text);
    } catch {
      continue;
    }
    if (!rows.length) continue;
    tickets++;
    for (const row of rows) {
      former += formerWeight(tokensOfRow(row), row.model);
      listed += listWeight(tokensOfRow(row), row.model, { fast: row.speed === 'fast', aggregate: true }, cat);
    }
  }
  return { tickets, former, catalog: listed, factor: former ? listed / former : null };
}


export function catalogNotes(cat = catalog()) {
  return [
    ...unknownModels().map((model) => `model ${model} has no catalog entry -- priced at the unknown-model rate 5 / 25 USD per Mtok`),
    ...approximateModels().map(
      (model) => `model ${model} has a long-prompt rate; Agent Breakdown rows are aggregates, so they are priced at the base rate -- an approximation`,
    ),
    ...(cat.warning ? [cat.warning] : []),
  ];
}

export function ratesTable(cat = catalog()) {
  const lines = [`catalog of Claude Code ${cat.version} (${cat.source}); USD per Mtok; W per token = rate / ${BASE_RATE} / ${CALIBRATION}`];
  lines.push(['model', 'input', 'output', 'cache w 5m', 'cache w 1h', 'cache read'].join('\t'));
  for (const m of cat.models) {
    const r = cat.tiers[m.tier];
    lines.push([m.id, r.input, r.output, r.cacheWrite5m, r.cacheWrite1h, r.cacheRead].join('\t'));
  }
  const fastLine = (label, r) => [label, r.input, r.output, r.cacheWrite5m, r.cacheWrite1h, r.cacheRead].join('\t');
  for (const [id, r] of Object.entries(cat.fast.byModel)) lines.push(fastLine(`${id} (fast)`, r));
  if (cat.fast.others === 'standard') {
    lines.push('other catalog models (fast)\ttheir standard rates');
    lines.push(fastLine('unknown model (fast)', cat.fast.default));
  } else lines.push(fastLine('other models (fast)', cat.fast.default));
  lines.push(fastLine('unknown model', cat.unknown));
  if (cat.warning) lines.push(`WARNING ${cat.warning}`);
  return lines.join('\n');
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const args = process.argv.slice(2);
  const cat = catalog();
  process.stdout.write(`${ratesTable(cat)}\n`);
  if (args.includes('--calibrate')) {
    const root = mainCheckoutRoot(process.cwd());
    const dir = existsSync(ticketsDirOf(process.cwd())) ? ticketsDirOf(process.cwd()) : ticketsDirOf(root);
    const { tickets, former, catalog: listed, factor } = calibrate(dir, cat);
    process.stdout.write(
      `calibration over ${tickets} finished tickets: former total ${former.toFixed(0)}, catalog total ${listed.toFixed(0)}, factor catalog/former ${factor?.toFixed(6)} (CALIBRATION is ${CALIBRATION})\n`,
    );
  }
}
