#!/usr/bin/env node
// managed by the flow -- an update replaces this file
import { execFileSync } from 'node:child_process';
import { FILES } from '../lib/names.mjs';
import { readTypedOr, writeTyped } from '../lib/typed.mjs';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BUFFER = 64 * 1024 * 1024;
const PROOF_FILE = FILES.gateProof;
const MAX_PROOFS = 20;
const NAMED_PATHS = 3;
const OBJECT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/i;
const ALL_ZEROS = /^0+$/;
const USAGE = 'usage: gate-proof.mjs check (reads the refs of a push on stdin)';

const SUITE_RUN = String.raw`(all|none|files:\d+|tags:(@[a-z]+(:[a-z-]+)?(\+@[a-z]+(:[a-z-]+)?)*(\+files:\d+)?|files:\d+))`;
export const SUITES_PATTERN = new RegExp(`^(full|selective:(sql|api|web)=${SUITE_RUN}(,(sql|api|web)=${SUITE_RUN}){0,2})$`);

export const SCOPES = ['full', 'docs'];
export const PROVEN_MARKER = '[gate-proof] every ref this push sends is proven';

export class ProofError extends Error {}

function git(args, options) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

const NAMED_ESCAPES = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

export function oneLine(text) {
  let line = '';
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    const control = code < 0x20 || code === 0x7f;
    line += control ? (NAMED_ESCAPES[char] ?? `\\x${code.toString(16).padStart(2, '0')}`) : char;
  }
  return line;
}

function failure(error) {
  if (error instanceof ProofError) return error.message;
  if (typeof error?.stderr !== 'string') return error?.message ?? String(error);
  const first = error.stderr.trim().split('\n')[0];
  return first ? `git failed: ${first}` : `git failed: ${error.message}`;
}

export function shortTree(tree) {
  return tree.slice(0, 10);
}

export function describeProof(proof) {
  const suites = proof.suites === undefined ? '' : `, suites ${proof.suites}`;
  return `tree ${shortTree(proof.tree)}, ${proof.scope} path${suites}, ${proof.at}`;
}

function proofFile(cwd) {
  return join(git(['rev-parse', '--absolute-git-dir'], { cwd }).trim(), PROOF_FILE);
}

// The proofs of flow-gate-proof.json, read through its schema; none when it is missing or does not match.
export function readProofs(cwd = process.cwd()) {
  let file;
  try {
    file = proofFile(cwd);
  } catch {
    return [];
  }
  return readTypedOr(file, 'flow-gate-proof', { proofs: [] }).proofs.slice(0, MAX_PROOFS);
}

const writeProofs = (proofs, cwd) => writeTyped(proofFile(cwd), 'flow-gate-proof', { proofs });

export function dirtyPaths(cwd = process.cwd()) {
  const out = git(['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd });
  const parts = out.split('\0');
  const paths = [];
  for (let at = 0; at < parts.length; at += 1) {
    const entry = parts[at];
    if (entry.length < 4) continue;
    paths.push(entry.slice(3));
    if ('RC'.includes(entry[0]) || 'RC'.includes(entry[1])) at += 1;
  }
  return paths;
}

function headTree(cwd) {
  return git(['rev-parse', '--verify', 'HEAD^{tree}'], { cwd }).trim();
}

export function currentTree(cwd = process.cwd()) {
  const dirty = dirtyPaths(cwd);
  if (dirty.length > 0) {
    const named = dirty.slice(0, NAMED_PATHS).join(', ');
    const rest = dirty.length > NAMED_PATHS ? ', ...' : '';
    const count = `${dirty.length} ${dirty.length === 1 ? 'path' : 'paths'}`;
    throw new ProofError(
      `the working tree differs from HEAD (${count}: ${named}${rest}); the proof binds to HEAD's tree -- commit or stash first`,
    );
  }
  return headTree(cwd);
}

export function findProof(tree, cwd = process.cwd()) {
  return readProofs(cwd).find((proof) => proof.tree === tree);
}

export function recordProof(tree, scope, { cwd = process.cwd(), now = new Date(), suites } = {}) {
  if (!SCOPES.includes(scope)) {
    throw new ProofError(`the scope of a proof is ${SCOPES.join(' or ')}, not "${scope ?? ''}"`);
  }
  if (typeof tree !== 'string' || !OBJECT_ID.test(tree)) {
    throw new ProofError(`"${tree ?? ''}" is not a tree id`);
  }
  if (suites !== undefined && (scope !== 'full' || !SUITES_PATTERN.test(suites))) {
    throw new ProofError(`"${suites}" is not a suite set of a full gate`);
  }
  const current = currentTree(cwd);
  if (current !== tree) {
    throw new ProofError(
      `HEAD's tree is ${shortTree(current)} now, not ${shortTree(tree)}, the tree the gate ran on -- HEAD moved while it ran; run the gate again`,
    );
  }
  const head = git(['rev-parse', '--verify', 'HEAD'], { cwd }).trim();
  const proof = { tree, scope, ...(suites === undefined ? {} : { suites }), head, at: now.toISOString() };
  const others = readProofs(cwd).filter((existing) => existing.tree !== tree);
  writeProofs([proof, ...others].slice(0, MAX_PROOFS), cwd);
  return proof;
}

function treeOfObject(oid, cwd) {
  if (!OBJECT_ID.test(oid)) return null;
  try {
    return git(['rev-parse', '--verify', '--quiet', `${oid}^{tree}`], { cwd }).trim() || null;
  } catch {
    return null;
  }
}

function parseRefs(input) {
  const refs = [];
  for (const raw of input.split('\n')) {
    const fields = raw.trim().split(/\s+/);
    if (fields[0] === '') continue;
    const [, oid = '', ref = fields[0]] = fields;
    refs.push({ ref, oid, deletion: ALL_ZEROS.test(oid) });
  }
  return refs;
}

export function checkPush(input, cwd = process.cwd()) {
  const proofs = readProofs(cwd);
  const refs = parseRefs(input).map(({ ref, oid, deletion }) => {
    if (deletion) return { ref, kind: 'deletion' };
    const tree = treeOfObject(oid, cwd);
    const proof = tree === null ? undefined : proofs.find((candidate) => candidate.tree === tree);
    return proof ? { ref, kind: 'proven', proof } : { ref, kind: 'unproven', tree, oid };
  });
  const sent = refs.filter((entry) => entry.kind !== 'deletion');
  return { refs, proven: sent.length > 0 && sent.every((entry) => entry.kind === 'proven') };
}

function describeRef(entry) {
  if (entry.kind === 'deletion') return `${entry.ref}: a deletion, nothing to prove`;
  if (entry.kind === 'proven') return `${entry.ref}: proven -- ${describeProof(entry.proof)}`;
  if (entry.tree === null) return `${entry.ref}: no proof -- git cannot read ${entry.oid}`;
  return `${entry.ref}: no proof for tree ${shortTree(entry.tree)}`;
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function run(command) {
  const cwd = process.cwd();
  if (command === 'check') {
    const result = checkPush(readStdin(), cwd);
    for (const entry of result.refs) process.stdout.write(`${describeRef(entry)}\n`);
    if (!result.proven) return 1;
    process.stdout.write(`${PROVEN_MARKER}\n`);
    return 0;
  }
  process.stderr.write(`[gate-proof] ${USAGE}\n`);
  return 1;
}

function main() {
  const [command] = process.argv.slice(2);
  try {
    process.exitCode = run(command);
  } catch (error) {
    process.stderr.write(`[gate-proof] ${oneLine(failure(error))}\n`);
    process.exitCode = 1;
  }
}

export function runsAsMain(moduleUrl) {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
}

if (runsAsMain(import.meta.url)) main();
