// managed by the flow -- an update replaces this file
import { execFileSync } from 'node:child_process';

import { TICKETS_PATH, TICKET_PATH_PATTERN, readFrontmatter } from './read-tickets.mjs';

const MAX_BUFFER = 256 * 1024 * 1024;
const GIT_ENV = { ...process.env, LC_ALL: 'C', LANGUAGE: '', GIT_TERMINAL_PROMPT: '0' };
const TICKET_FIELDS = ['status', 'type', 'title', 'statusdate', 'prio', 'depends'];
const memo = new Map();

const git = (root, args, input) =>
  execFileSync('git', args, {
    cwd: root,
    input,
    maxBuffer: MAX_BUFFER,
    env: GIT_ENV,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });

export function catFileBatch(root, objects) {
  if (!objects.length) return [];
  const out = git(root, ['cat-file', '--batch'], `${objects.join('\n')}\n`);
  const contents = [];
  let at = 0;
  for (let i = 0; i < objects.length; i++) {
    const end = out.indexOf(0x0a, at);
    const header = out.subarray(at, end).toString('latin1');
    at = end + 1;
    if (header.endsWith(' missing')) {
      contents.push(null);
      continue;
    }
    const size = Number(header.split(' ')[2]);
    contents.push(out.subarray(at, at + size));
    at += size + 1;
  }
  return contents;
}

const textOf = (buffer) => buffer.toString('utf-8').replace(/^﻿/, '').replace(/\r\n/g, '\n');

export function ticketsAtRef(root, ref) {
  const sha = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).toString().trim();
  const key = `${root}\0${sha}`;
  if (memo.has(key)) return memo.get(key);
  const listed = git(root, ['ls-tree', '-r', '-z', sha, '--', TICKETS_PATH])
    .toString('latin1')
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t');
      return { blob: entry.slice(0, tab).split(' ')[2], path: entry.slice(tab + 1) };
    })
    .filter(({ path }) => TICKET_PATH_PATTERN.test(path));
  const blobs = catFileBatch(
    root,
    listed.map(({ blob }) => blob),
  );
  const tickets = new Map();
  listed.forEach(({ path }, at) => {
    if (blobs[at] === null) return;
    try {
      const { fields } = readFrontmatter(textOf(blobs[at]), path);
      tickets.set(
        TICKET_PATH_PATTERN.exec(path)[1],
        Object.fromEntries(TICKET_FIELDS.map((field) => [field, fields[field] ?? null])),
      );
    } catch {
      return;
    }
  });
  memo.clear();
  memo.set(key, tickets);
  return tickets;
}
