#!/usr/bin/env node
// managed by the flow -- an update replaces this file
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, statSync, writeSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { BOARD_FOLDER, FLOW_FOLDER, FLOW_README_FILE, SCRIPTS_FOLDER, TICKETS_PATH } from '../lib/flow-folder.mjs';
import { projectRoot } from '../lib/roots.mjs';

const ROOT = projectRoot();

const EXCLUDE = new Set(['.git', 'node_modules', 'dist', '.worktrees', '.turbo', 'coverage', '.cache']);
const DOT_FOLDERS = new Set(['.github', '.claude']);
// The dotted paths taken in as a whole: the tickets, the rules, the scripts, the board and the README of the flow's folder,
// while the rest of that folder, its runtime among it, stays out.
const DOT_PATHS = Object.freeze([`${TICKETS_PATH}/`, `${FLOW_FOLDER}/rules/`, `${SCRIPTS_FOLDER}/`, `${BOARD_FOLDER}/`, FLOW_README_FILE]);

function taken(path) {
  const inside = DOT_PATHS.find((prefix) => path.startsWith(prefix));
  return (inside ? path.slice(inside.length) : path)
    .split('/')
    .every((part) => !EXCLUDE.has(part) && (!part.startsWith('.') || DOT_FOLDERS.has(part)));
}

function findMdFiles() {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], {
    cwd: ROOT,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean)
    .filter(taken)
    .filter((path) => lstatSync(join(ROOT, path), { throwIfNoEntry: false })?.isFile());
}

const mdFiles = [...new Set(findMdFiles())].sort();
const mdSet = new Set(mdFiles);

const LINK_RE = /!?@?\[.*?\]\(([^)\s]+)(?:\s+["'].*?["'])?\)/g;
const REF_RE = /^\s*\[([^\]]+)\]:\s*(\S+)/gm;

const edges = new Map();
const broken = [];
const inDegree = new Map();
const outDegree = new Map();

for (const f of mdFiles) {
  edges.set(f, new Set());
  inDegree.set(f, 0);
  outDegree.set(f, 0);
}

for (const src of mdFiles) {
  const content = readFileSync(join(ROOT, src), 'utf-8');
  const srcDir = dirname(join(ROOT, src));

  const targets = [];
  let m;
  while ((m = LINK_RE.exec(content)) !== null) targets.push(m[1]);
  while ((m = REF_RE.exec(content)) !== null) targets.push(m[2]);

  for (const raw of targets) {
    const rawClean = raw.trim();
    if (rawClean.startsWith('#') || rawClean.includes('://') || rawClean.startsWith('mailto:')) continue;
    const clean = rawClean.split('#')[0].split('?')[0];
    if (!clean) continue;

    let targetPath;
    if (clean.startsWith('/')) {
      targetPath = resolve(ROOT, clean.slice(1));
    } else {
      targetPath = resolve(srcDir, clean);
    }

    if (existsSync(targetPath) && statSync(targetPath).isDirectory()) {
      if (existsSync(join(targetPath, 'README.md'))) {
        targetPath = join(targetPath, 'README.md');
      } else if (existsSync(join(targetPath, 'index.md'))) {
        targetPath = join(targetPath, 'index.md');
      }
    }

    const rel = relative(ROOT, targetPath).replace(/\\/g, '/');
    if (mdSet.has(rel)) {
      edges.get(src).add(rel);
    } else if (clean.endsWith('.md')) {
      broken.push({ from: src, link: raw, resolved: rel });
    }
  }
}

for (const [src, targets] of edges.entries()) {
  outDegree.set(src, targets.size);
  for (const t of targets) {
    inDegree.set(t, (inDegree.get(t) || 0) + 1);
  }
}

const unreferenced = mdFiles.filter((f) => inDegree.get(f) === 0);
const deadEnds = mdFiles.filter((f) => outDegree.get(f) === 0 && inDegree.get(f) > 0);
const isolated = mdFiles.filter((f) => outDegree.get(f) === 0 && inDegree.get(f) === 0);

const cycles = [];
const visited = new Set();
const stack = [];
const onStack = new Set();

function dfs(u) {
  visited.add(u);
  stack.push(u);
  onStack.add(u);

  for (const v of [...edges.get(u)].sort()) {
    if (!visited.has(v)) {
      dfs(v);
    } else if (onStack.has(v)) {
      const idx = stack.indexOf(v);
      cycles.push(stack.slice(idx).concat([v]));
    }
  }

  stack.pop();
  onStack.delete(u);
}

for (const f of mdFiles) {
  if (!visited.has(f)) dfs(f);
}

const uniqueCycles = new Set();
for (const c of cycles) {
  const loop = c.slice(0, -1);
  let minIdx = 0;
  for (let i = 1; i < loop.length; i++) {
    if (loop[i] < loop[minIdx]) minIdx = i;
  }
  const norm = loop.slice(minIdx).concat(loop.slice(0, minIdx)).join(' -> ');
  uniqueCycles.add(norm);
}

if (process.argv.includes('--json')) {
  writeSync(
    1,
    JSON.stringify(
      {
        total: mdFiles.length,
        unreferenced,
        deadEndsCount: deadEnds.length,
        isolated,
        broken,
        cyclesCount: uniqueCycles.size,
      },
      null,
      2,
    ) + '\n',
  );
  process.exit(0);
}

console.log('=== MARKDOWN LINK GRAPH AUDIT ===');
console.log(`Total Markdown Files : ${mdFiles.length}`);
console.log(`Broken Internal Links: ${broken.length}`);
console.log(`Unreferenced Files   : ${unreferenced.length} (in-degree = 0)`);
console.log(`Dead-End Files       : ${deadEnds.length} (incoming links, 0 outgoing)`);
console.log(`Isolated Files       : ${isolated.length} (0 in, 0 out)`);
console.log(`Unique Cycles/Loops  : ${uniqueCycles.size}\n`);

console.log('--- UNREFERENCED FILES ---');
for (const u of unreferenced) {
  console.log(`  ${u} (out: ${outDegree.get(u)})`);
}
