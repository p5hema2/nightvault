#!/usr/bin/env node
// managed by the flow -- an update replaces this file
import { envOf } from '../lib/names.mjs';

const lane = (envOf('LANE') ?? '').trim();
if (!lane) process.exit(0);
process.stderr.write(
  `This session is the worker ${lane}, and a worker never asks. A domain or architecture question ends your work ` +
    "on the ticket: write it into the ticket's `## Needs input` -- the question in one sentence, each option with " +
    'what it costs, and your recommendation -- build nothing further on it, flip it to needs-input, and land the ' +
    "ticket's update as .claude-flow/rules/flow/5-worker/07-analyse.md#the-code-kept-at-needs-input says. Every other " +
    'question is yours to decide. (.claude-flow/rules/flow/5-worker/06-session.md#never-waiting-for-a-person)\n',
);
process.exit(2);
