#!/usr/bin/env node
// managed by the flow -- an update replaces this file
/**
 * Asks the Antigravity CLI (`agy`) one question as a second model: the command of an external reviewer named `agy`
 * (5-worker/11-review.md, "External reviewers"); /flow:agy says how `agy` is called.
 *
 *   agy.mjs [<agy argument>]... < prompt
 *     Reads the prompt on stdin and runs `agy <arguments> --mode plan --output-format json -p=<prompt>`, the prompt
 *     inline with "use no tools" ahead of it; plan mode keeps `agy` from editing the tree. Every argument goes to
 *     `agy`, such as `--model <model>`.
 *
 * Prints the answer on stdout when `agy` reports SUCCESS, a non-empty response and no denied tool.
 *
 * Exit codes:
 *   0  the answer is printed.
 *   1  no answer: an empty prompt, `agy` missing or failing, a prompt too long for one argument, no JSON, a status
 *      other than SUCCESS, a denied tool or an empty response; stderr says which.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const NO_TOOLS = 'Use no tools: everything you need is in this prompt.\n\n';

function fail(line) {
  process.stderr.write(`agy: ${line}\n`);
  return 1;
}

function main() {
  const prompt = readFileSync(0, 'utf8');
  if (!prompt.trim()) return fail('the prompt comes on stdin, and it was empty');
  const run = spawnSync('agy', [...process.argv.slice(2), '--mode', 'plan', '--output-format', 'json', `-p=${NO_TOOLS}${prompt}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (run.error?.code === 'E2BIG') return fail('the prompt is too long for one argument (about 128 KiB); send less of the diff');
  if (run.error) return fail(`could not run: ${run.error.message}`);
  let out;
  try {
    out = JSON.parse(run.stdout);
  } catch {
    return fail(`no JSON (exit ${run.status}): ${(run.stdout || run.stderr || '').trim().split('\n').slice(0, 5).join(' / ')}`);
  }
  const denied = out.denied_actions && (Array.isArray(out.denied_actions) ? out.denied_actions.length : Object.keys(out.denied_actions).length);
  if (out.status !== 'SUCCESS') return fail(`status ${out.status ?? 'missing'}: ${String(out.error ?? out.response ?? '').trim().slice(0, 500)}`);
  if (denied) return fail(`it asked for a tool and was denied: ${JSON.stringify(out.denied_actions).slice(0, 500)}`);
  if (typeof out.response !== 'string' || !out.response.trim()) return fail('status SUCCESS with an empty response');
  process.stdout.write(`${out.response.trim()}\n`);
  return 0;
}

process.exitCode = main();
