#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Reads the frontmatter of every tracked Markdown file outside the tickets folder, and writes the generated document
 * maps between `<!-- docs-map:start -->` and `<!-- docs-map:end -->` in the files it is given. A head names a `tier`,
 * one of `always`, `nice` or `lookup`, shown as always, nice to know and look up; a project's file without one counts
 * as look up. The files in EXEMPT get a fixed kind, purpose and tier (look up); their frontmatter is not checked. A map's link
 * text is each file's first `# ` heading.
 *
 * It checks the frontmatter and the Markdown links of the flow's own files only, the tracked ones in its folders that
 * are none of the project's paths (`flowOwned` of `lib/flow-owned.mjs`). A project builds its docs its own way: the
 * flow may write a map into a project's file, but depends on no kind, purpose or tier being there. A value a project's
 * document lacks is a dash in the map, never a finding.
 *
 *   build-docs-index.mjs [--check] [--index <file>]
 *
 * --index <file>  The file whose map is the tree of every document under its own folder (the flow's INDEX.md): each
 *                 document once, in tree order (a folder's README.md first in it, numbers sorted as numbers), indented
 *                 by folder, its title the link, then its tier and its purpose.
 * --check         Writes nothing; fails on drift or a finding (exit 1).
 * With no file named, it checks the flow's own files and writes no map.
 *
 * A finding: the file named by --index is not a tracked Markdown file, lacks the marker pair or is a symbolic link,
 * or, in one of the flow's own files, a link to a Markdown file points nowhere, the frontmatter does not match the
 * document's schema (.claude-flow/schemas/document.schema.json), or it breaks a rule of /flow:doc-release the schema
 * cannot say — a release stamp that does not fit the kind, a ticket that does not exist, a checked-against path outside
 * the repository or missing among them. The files in EXEMPT get the link check alone. One of the flow's own documents that is verified
 * and whose checked-against file was changed after its checked-at commit is a finding; in a shallow clone that
 * comparison is skipped.
 *
 * Exit 0: all good, or, without --check, the maps written and the findings printed as warnings.
 * Exit 1: with --check, the map of --index has drifted from the frontmatter, or a finding stands.
 * Exit 2: a usage error.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';

import { AGENTS_FOLDER, FLOW_COMMANDS_FOLDER, FLOW_ROLES_FOLDER } from '../lib/flow-config.mjs';
import { RULES_FOLDER, patternOf } from '../lib/flow-folder.mjs';
import { flowOwned } from '../lib/flow-owned.mjs';
import { applyMarkerBlock, readDocFrontmatter } from '../lib/read-docs.mjs';
import { readTickets, ROOT, TICKETS_PATH } from '../lib/read-tickets.mjs';
import { flowCommand, flowScript } from '../lib/roots.mjs';
import { TypedError, schemaOf, typedText } from '../lib/typed.mjs';
import { YamlError } from '../lib/yaml.mjs';

const USAGE =
  'usage: build-docs-index.mjs [--check] [--index <file>]\n' +
  '  --index       the file whose docs-map block gets the tree of every document under its own folder, with tier and purpose\n' +
  '  no target     checks the frontmatter and the links of the flow\'s own files and writes nothing';

function parseArgs(argv) {
  const out = { checkOnly: false, index: null };
  const usageError = (message) => {
    console.error(`[build-docs-index] ${message}\n${USAGE}`);
    process.exit(2);
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[(i += 1)];
      if (next === undefined || next === '' || next.startsWith('--')) usageError(`${arg} needs a value`);
      return next;
    };
    if (arg === '--check') out.checkOnly = true;
    else if (arg === '--index') out.index = value();
    else usageError(`unknown argument "${arg}"`);
  }
  return out;
}

const ARGS = parseArgs(process.argv.slice(2));
const checkOnly = ARGS.checkOnly;
const INDEX = ARGS.index;

// The kinds and tiers, with every other field of a head, stand in the document's schema (.claude-flow/schemas/).
const VALID_KINDS = schemaOf('document').properties.kind.enum;
// A head's tier and how a map shows it; a project's file without one counts as look up.
const TIER_LABELS = Object.freeze({ always: 'always', nice: 'nice to know', lookup: 'look up' });
const DEFAULT_TIER = 'lookup';
const tierOf = (value) => (Object.hasOwn(TIER_LABELS, value) ? value : DEFAULT_TIER);
const TICKETS_PREFIX = `${TICKETS_PATH}/`;

function gitLsFiles(pattern) {
  return execFileSync('git', ['ls-files', pattern], { cwd: ROOT, encoding: 'utf-8' }).split('\n').filter(Boolean);
}

const COMMIT_HASH = /^[0-9a-f]{7,40}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf-8' }).trim();
}

function commitTime(sha) {
  if (!sha || sha.startsWith('-')) return null;
  try {
    git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]);
    return Number(git(['show', '-s', '--format=%ct', `${sha}^{commit}`]));
  } catch {
    return null;
  }
}

function isShallow() {
  try {
    return git(['rev-parse', '--is-shallow-repository']) === 'true';
  } catch {
    return false;
  }
}

const SHALLOW = isShallow();
if (SHALLOW) {
  console.warn('[build-docs-index] drift comparison skipped -- shallow clone, the history is incomplete.');
}

const FROM_DESCRIPTION = Symbol("purpose is this file's own description, first sentence only");
const fileIn = (folder) => new RegExp(`^${patternOf(folder)}/[^/]+\\.md$`);
const DESCRIBED = [fileIn(AGENTS_FOLDER), fileIn(FLOW_ROLES_FOLDER), fileIn(FLOW_COMMANDS_FOLDER), /^\.claude\/skills\/[^/]+\/SKILL\.md$/];
const EXEMPT = [
  { test: (p) => DESCRIBED.some((re) => re.test(p)), kind: 'normative', purpose: FROM_DESCRIPTION },
  {
    test: (p) => p === '.github/PULL_REQUEST_TEMPLATE.md',
    kind: 'normative',
    purpose: 'The skeleton a pull-request body is written into.',
  },
  {
    test: (p) => p === 'README.md',
    kind: 'current',
    purpose: 'What this repository is, what it is built from, and how to start it.',
  },
  {
    test: (p) => p === 'CLAUDE.md',
    kind: 'normative',
    purpose: "The project's instructions for a Claude session.",
  },
  {
    test: (p) => p === `${RULES_FOLDER}/2-tickets/example-ticket.md`,
    kind: 'normative',
    purpose:
      'The ticket file format, every field populated once.',
  },
];

function exemptRule(path) {
  return EXEMPT.find((rule) => rule.test(path));
}

// The title of a document: its first `# ` line outside a code fence, after the frontmatter.
function titleOf(body) {
  let fence = null;
  for (const line of body) {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && line.trim() === open[1]) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    const heading = /^# +(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) return heading[1];
  }
  return '';
}

function firstSentence(text) {
  const trimmed = text.trim();
  const m = /^(.*?[.!?])(?:\s|$)/.exec(trimmed);
  return m ? m[1].trim() : trimmed;
}

const ticketIds = new Set(readTickets().tickets.map((t) => t.id));

const violations = [];
const records = [];

const walked = gitLsFiles('*.md').filter((p) => !p.startsWith(TICKETS_PREFIX));
for (const path of walked) {
  const content = readFileSync(join(ROOT, path), 'utf-8');
  const rule = exemptRule(path);

  if (rule) {
    const { fields, body } = readDocFrontmatter(content);
    const purpose = rule.purpose === FROM_DESCRIPTION ? firstSentence(fields.description ?? '') : rule.purpose;
    records.push({ path, kind: rule.kind, purpose, tier: DEFAULT_TIER, title: titleOf(body), own: flowOwned(path) });
    continue;
  }

  const own = flowOwned(path);
  const { fields: loose, body } = readDocFrontmatter(content);
  // A project's document is its own: the flow's own files alone are read through the document's schema.
  let fields = loose;
  if (own) {
    try {
      fields = typedText(content, 'document', path);
    } catch (error) {
      if (error instanceof TypedError) violations.push(...error.problems.map((problem) => `${path}: ${problem}`));
      else if (error instanceof YamlError) violations.push(`${path}: the frontmatter cannot be read -- ${error.message}`);
      else throw error;
    }
  }
  const kind = fields.kind ?? '';
  const purpose = typeof fields.purpose === 'string' ? fields.purpose : '';
  const tier = Array.isArray(fields.tier) ? `[${fields.tier.join(', ')}]` : (fields.tier ?? '');
  const checkedAgainst = Array.isArray(fields['checked-against']) ? fields['checked-against'] : [];
  const ticket = Array.isArray(fields.ticket) ? fields.ticket : [];
  records.push({
    path,
    kind,
    purpose,
    checkedOn: fields['checked-on'] ?? '',
    checkedBy: fields['checked-by'] ?? '',
    checkedAgainst,
    ticket,
    tier: tierOf(tier),
    title: titleOf(body),
    own,
  });

  // The check holds only the flow's own files to its rules; what follows is what the schema cannot say.
  if (!own || fields === loose) continue;
  for (const id of ticket) {
    if (!ticketIds.has(id)) violations.push(`${path}: ticket "${id}" does not exist under ${TICKETS_PATH}/`);
  }
  for (const p of checkedAgainst) {
    if (p && (isAbsolute(p) || relative(ROOT, join(ROOT, p)).startsWith('..'))) {
      violations.push(`${path}: checked-against path "${p}" lies outside the repository`);
    } else if (p && !existsSync(join(ROOT, p))) violations.push(`${path}: checked-against path "${p}" does not exist`);
  }
  if (kind === 'current' && !['verified', 'unverified'].includes(fields['doc-status'])) {
    violations.push(`${path}: doc-status is "${fields['doc-status'] ?? '(missing)'}", allowed are verified|unverified`);
  }
  if (VALID_KINDS.includes(kind) && kind !== 'current') {
    const carries =
      fields['doc-status'] !== undefined ||
      fields['checked-on'] !== undefined ||
      fields['checked-by'] !== undefined ||
      checkedAgainst.length > 0;
    if (carries) {
      violations.push(
        `${path}: kind is "${kind}" but carries doc-status/checked-* -- a release stamp belongs to kind: current only`,
      );
    }
  }
  if (kind === 'history' && !ISO_DATE.test(fields['as-of'] ?? '')) {
    violations.push(`${path}: kind is "history" without "as-of: YYYY-MM-DD" (found: ${fields['as-of'] ?? '—'})`);
  }
  if (kind === 'current' && fields['doc-status'] === 'verified') {
    if (!fields['checked-on']) violations.push(`${path}: doc-status: verified without checked-on`);
    if (!fields['checked-by'] || fields['checked-by'] === '-') {
      violations.push(`${path}: doc-status: verified without checked-by`);
    }
    if (!fields['checked-at']) {
      violations.push(`${path}: doc-status: verified without checked-at -- the commit it was read against`);
    }
    if (!checkedAgainst.length) violations.push(`${path}: doc-status: verified without a non-empty checked-against`);
    const checkedAt = fields['checked-at'];
    if (checkedAt && !COMMIT_HASH.test(checkedAt)) {
      violations.push(
        `${path}: checked-at "${checkedAt}" is not a commit hash (7 to 40 hex digits, \`git rev-parse --short HEAD\`) -- a ref such as HEAD moves with every commit and switches the drift check off`,
      );
    }
    const stamp = COMMIT_HASH.test(checkedAt ?? '') ? commitTime(checkedAt) : null;
    if (checkedAt && COMMIT_HASH.test(checkedAt) && stamp === null) {
      violations.push(
        `${path}: checked-at is "${fields['checked-at']}", which resolves to no commit in this repository`,
      );
    }
    if (stamp !== null && !SHALLOW) {
      for (const p of checkedAgainst) {
        if (!p || isAbsolute(p) || relative(ROOT, join(ROOT, p)).startsWith('..') || !existsSync(join(ROOT, p)))
          continue;
        try {
          const last = git(['log', '-1', '--format=%ct', '--', p]);
          if (last !== '' && Number(last) > stamp) {
            violations.push(
              `${path}: signed off ${new Date(stamp * 1000).toISOString()}, but "${p}" was changed afterwards ` +
                `(${new Date(Number(last) * 1000).toISOString()}, ${git(['log', '-1', '--format=%h %s', '--', p])}). ` +
                'Either re-check it and have it signed off again, or set doc-status back to unverified.',
            );
          }
        } catch (error) {
          violations.push(`${path}: the drift check of "${p}" failed -- ${String(error.message).split('\n')[0]}`);
        }
      }
    }
  }
}

const walkedSet = new Set(walked);
const namedFiles = INDEX === null ? [] : [INDEX];
const untracked = new Set(namedFiles.filter((file) => !walkedSet.has(file)));
for (const file of untracked) {
  violations.push(
    `${file}: named as a target, but not one of the ${walked.length} tracked markdown files the walk read -- ` +
      'is the path right, is the file committed, and is git ls-files reading the right tree?',
  );
}

const byPath = new Map(records.map((r) => [r.path, r]));

const audit = JSON.parse(
  execFileSync(process.execPath, [flowScript('docs/markdown-graph-audit.mjs'), '--json'], {
    cwd: ROOT,
    encoding: 'utf-8',
  }),
);
for (const b of audit.broken) {
  if (!byPath.get(b.from)?.own) continue;
  violations.push(`${b.from}: broken link "${b.link}" (resolved to ${b.resolved})`);
}

// A value written into a map, its comment marks escaped, so that no value writes a marker into the map.
function unmarked(text) {
  return text.replace(/<!--/g, '&lt;!--').replace(/-->/g, '--&gt;');
}

function linkFrom(fromPath, toPath) {
  return relative(dirname(join(ROOT, fromPath)), join(ROOT, toPath)).replace(/\\/g, '/');
}

const INDEX_DIR = INDEX === null || dirname(INDEX) === '.' ? '' : `${dirname(INDEX)}/`;

// Names in tree order: runs of digits compared as numbers, the rest ignoring case, then as written.
function chunks(name) {
  return name.match(/\d+|\D+/g) ?? [];
}
function byName(a, b) {
  const x = chunks(a);
  const y = chunks(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const digits = /^\d/.test(x[i]) && /^\d/.test(y[i]);
    const order = digits ? Number(x[i]) - Number(y[i]) : x[i].toLowerCase() < y[i].toLowerCase() ? -1 : x[i].toLowerCase() > y[i].toLowerCase() ? 1 : 0;
    if (order !== 0) return order;
  }
  if (x.length !== y.length) return x.length - y.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

function oneLine(value) {
  return unmarked(String(value ?? '').replace(/\s*\n\s*/g, ' ')).trim();
}

// The tree of every document under the index's folder, but the index itself: a folder's line is its README.md, else
// its name; its documents and folders follow one indent deeper, in name order.
function indexTree() {
  const top = { name: '', rel: '', files: [], folders: new Map() };
  for (const r of records) {
    if (!r.path.startsWith(INDEX_DIR) || r.path === INDEX) continue;
    const parts = r.path.slice(INDEX_DIR.length).split('/');
    let node = top;
    for (const part of parts.slice(0, -1)) {
      if (!node.folders.has(part)) node.folders.set(part, { name: part, rel: node.rel ? `${node.rel}/${part}` : part, files: [], folders: new Map() });
      node = node.folders.get(part);
    }
    node.files.push(r);
  }
  const headOf = new Map();
  const heads = new Set();
  const findHeads = (node) => {
    const head = node.files.find((r) => basename(r.path) === 'README.md');
    if (head) {
      headOf.set(node, head);
      heads.add(head.path);
    }
    for (const folder of node.folders.values()) findHeads(folder);
  };
  findHeads(top);

  const lines = [];
  const link = (r) => `[${oneLine(r.title || basename(r.path)).replace(/([[\]])/g, '\\$1')}](${linkFrom(INDEX, r.path)})`;
  const docLine = (r, depth) => {
    lines.push(`${'  '.repeat(depth)}- ${link(r)} · *${TIER_LABELS[r.tier]}* — ${oneLine(r.purpose) || '—'}`);
  };
  const walk = (node, depth) => {
    const head = headOf.get(node);
    if (head) docLine(head, depth);
    else if (node !== top) lines.push(`${'  '.repeat(depth)}- \`${node.name}/\``);
    const inner = node === top && !head ? depth : depth + 1;
    const children = [
      ...node.files.filter((r) => !heads.has(r.path)).map((r) => ({ name: basename(r.path), r })),
      ...[...node.folders.values()].map((folder) => ({ name: folder.name, folder })),
    ].sort((a, b) => byName(a.name, b.name));
    for (const child of children) {
      if (child.r) docLine(child.r, inner);
      else walk(child.folder, inner);
    }
  };
  walk(top, 0);
  return lines.join('\n');
}

const targets = INDEX === null ? [] : [{ readme: INDEX, inner: indexTree() }];

const written = [];
const drift = [];

for (const { readme, inner } of targets) {
  if (untracked.has(readme)) continue;
  const abs = join(ROOT, readme);
  if (lstatSync(abs).isSymbolicLink()) {
    violations.push(`${readme}: named as a target, but a symbolic link -- the map is written into the file itself, never through a link`);
    continue;
  }
  const current = readFileSync(abs, 'utf-8');
  const { content: next, found } = applyMarkerBlock(current, inner);
  if (!found) {
    violations.push(
      `${readme}: no <!-- docs-map:start --> / <!-- docs-map:end --> marker pair. ` +
        `It is a declared generation target, so a missing pair means its table is hand-written and ` +
        `unguarded -- put the markers back, or take the file out of the targets the project's docs-index command names.`,
    );
    continue;
  }
  if (next === current) continue;
  if (checkOnly) drift.push(readme);
  else written.push({ abs, next });
}

if (checkOnly) {
  if (drift.length === 0 && violations.length === 0) {
    console.log(`[build-docs-index] all good -- ${records.length} documents, ${targets.length} target files`);
    process.exit(0);
  }
  if (drift.length) {
    console.error('');
    console.error('  The generated map deviates from the frontmatter:');
    for (const p of drift) console.error(`    ${p}`);
    console.error('');
    console.error('  Repair -- this one command, then commit:');
    console.error('');
    console.error(`      ${flowCommand('docs/build-docs-index.mjs')} --index ${INDEX} && git add --update ${INDEX.split('/')[0]}`);
    console.error('');
  }
  if (violations.length) {
    console.error(`  ${violations.length} finding(s) that are not drift -- fix these in the document, not here:`);
    console.error('');
    for (const v of violations) console.error(`    ${v}`);
    console.error('');
  }
  process.exit(1);
}

for (const { abs, next } of written) writeFileSync(abs, next);
if (violations.length) {
  console.warn(`[build-docs-index] ${violations.length} finding(s) -- these will fail \`--check\` in the gate:`);
  for (const v of violations) console.warn(`  ${v}`);
}
console.log(
  `[build-docs-index] ${records.length} documents · ${written.length} table(s) written · ${violations.length} finding(s)`,
);
