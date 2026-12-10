// managed by the flow -- an update replaces this file
import { envOf } from './names.mjs';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative } from 'node:path';

export const QUIET_MS = 10 * 60 * 1000;
export const WAITING_TOOLS = new Set(['Agent', 'Task', 'AskUserQuestion', 'ExitPlanMode']);

export function projectSlug(repoRoot) {
  return String(repoRoot).replace(/[^A-Za-z0-9]/g, '-');
}

export function transcriptsDir(repoRoot, env = process.env) {
  if (envOf('AGENT_TRANSCRIPTS', env)) return envOf('AGENT_TRANSCRIPTS', env);
  const config = env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return join(config, 'projects', projectSlug(repoRoot));
}

const listDir = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function workflowName(sessionDir, wfId) {
  const run = readJson(join(sessionDir, 'workflows', `${wfId}.json`));
  if (run?.workflowName) return run.workflowName;
  const fromScript = /name:\s*'([^']+)'/.exec(run?.script ?? '')?.[1];
  if (fromScript) return fromScript;
  const script = listDir(join(sessionDir, 'workflows', 'scripts')).find((e) => e.name.endsWith(`-${wfId}.js`));
  return script ? script.name.slice(0, -`-${wfId}.js`.length) : wfId;
}

function agentRun(dir, file, kind, extra = {}) {
  const path = join(dir, file);
  const meta = readJson(path.replace(/\.jsonl$/, '.meta.json')) ?? {};
  return {
    path,
    kind,
    run: basename(file, '.jsonl').replace(/^agent-/, ''),
    agent: meta.agentType ?? null,
    description: meta.description ?? '',
    ...extra,
  };
}

export function listRuns(dir) {
  const runs = [];
  for (const entry of listDir(dir)) {
    if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      runs.push({
        path: join(dir, entry.name),
        kind: 'main',
        run: basename(entry.name, '.jsonl'),
        agent: 'main',
        description: '',
      });
      continue;
    }
    if (!entry.isDirectory() || entry.name === 'memory') continue;
    const sessionDir = join(dir, entry.name);
    const subagents = join(sessionDir, 'subagents');
    for (const sub of listDir(subagents)) {
      if (sub.isFile() && /^agent-.+\.jsonl$/.test(sub.name)) runs.push(agentRun(subagents, sub.name, 'subagent'));
    }
    for (const wf of listDir(join(subagents, 'workflows'))) {
      if (!wf.isDirectory()) continue;
      const wfDir = join(subagents, 'workflows', wf.name);
      const name = workflowName(sessionDir, wf.name);
      for (const file of listDir(wfDir)) {
        if (file.isFile() && /^agent-.+\.jsonl$/.test(file.name))
          runs.push(agentRun(wfDir, file.name, 'workflow', { workflow: name }));
      }
    }
  }
  return runs.map((r) => ({ ...r, rel: relative(dir, r.path).replace(/\\/g, '/') }));
}

function extrasOf(usage) {
  const extras = {};
  if (usage.speed && usage.speed !== 'standard') extras.speed = usage.speed;
  if (usage.service_tier && usage.service_tier !== 'standard') extras['service-tier'] = usage.service_tier;
  if (usage.inference_geo && !['not_available', 'standard', 'global'].includes(usage.inference_geo)) {
    extras['inference-geo'] = usage.inference_geo;
  }
  return extras;
}

function cacheWrites(usage) {
  const total = usage.cache_creation_input_tokens ?? 0;
  const oneHour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const fiveMin = usage.cache_creation?.ephemeral_5m_input_tokens ?? total - oneHour;
  return { fiveMin, oneHour };
}

export function usageCounts(usage) {
  const { fiveMin, oneHour } = cacheWrites(usage);
  return {
    input: usage.input_tokens ?? 0,
    cacheWrite5m: fiveMin,
    cacheWrite1h: oneHour,
    cacheRead: usage.cache_read_input_tokens ?? 0,
    output: 0,
  };
}

export function tallyCall(calls, message) {
  if (!message?.usage || !message.id || message.model === '<synthetic>') return;
  let call = calls.get(message.id);
  if (!call) {
    call = usageCounts(message.usage);
    calls.set(message.id, call);
  }
  call.output = Math.max(call.output, message.usage.output_tokens ?? 0);
}

export function tallyTotal(calls) {
  let sum = 0;
  for (const call of calls.values()) sum += call.input + call.cacheWrite5m + call.cacheWrite1h + call.cacheRead + call.output;
  return sum;
}

export function readRun(run, { now = Date.now() } = {}) {
  const notices = [];
  const text = readFileSync(run.path, 'utf8');
  const mtime = statSync(run.path).mtimeMs;
  const raw = text.split('\n');
  const terminated = text.endsWith('\n');
  const lines = raw.slice(0, -1);

  let trigger = null;
  const calls = [];
  const byId = new Map();
  const results = new Map();

  lines.forEach((line, index) => {
    if (!line.trim()) return;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      notices.push(`${run.rel}:${index + 1} is not JSON, skipped`);
      return;
    }
    const ts = o.timestamp ? Date.parse(o.timestamp) : null;
    if (o.type === 'user' && ts !== null) {
      trigger = ts;
      const content = o.message?.content;
      if (Array.isArray(content)) {
        for (const block of content)
          if (block?.type === 'tool_result' && block.tool_use_id) results.set(block.tool_use_id, ts);
      }
      return;
    }
    if (o.type !== 'assistant' || !o.message?.usage || !o.message.id || ts === null || Number.isNaN(ts)) return;
    if (run.kind === 'main' && o.isSidechain) return;
    if (o.message.model === '<synthetic>') return;
    const usage = o.message.usage;
    let call = byId.get(o.message.id);
    if (!call) {
      call = {
        id: o.message.id,
        model: o.message.model,
        effort: o.effort ?? 'none',
        extras: extrasOf(usage),
        branch: o.gitBranch ?? null,
        agent: run.agent ?? o.attributionAgent ?? 'unknown',
        at: o.timestamp,
        start: trigger ?? ts,
        last: ts,
        stop: false,
        tools: [],
        ...usageCounts(usage),
        webSearch: 0,
        webFetch: 0,
      };
      byId.set(call.id, call);
      calls.push(call);
    }
    call.last = ts ?? call.last;
    call.output = Math.max(call.output, usage.output_tokens ?? 0);
    call.webSearch = Math.max(call.webSearch, usage.server_tool_use?.web_search_requests ?? 0);
    call.webFetch = Math.max(call.webFetch, usage.server_tool_use?.web_fetch_requests ?? 0);
    if (o.message.stop_reason) call.stop = true;
    for (const block of o.message.content ?? []) {
      if (block?.type === 'tool_use' && block.id) call.tools.push({ id: block.id, name: block.name, at: ts });
    }
  });

  if (!terminated && raw.at(-1)?.trim())
    notices.push(`${run.rel}: last line still being written, left for the next run`);
  const quiet = now - mtime >= QUIET_MS;

  return {
    notices,
    description: run.description,
    calls: calls.map((call, i) => {
      const answered = call.tools.every((t) => results.has(t.id));
      const complete = (call.stop && answered) || i < calls.length - 1 || quiet;
      const toolEnds = call.tools
        .filter((t) => !WAITING_TOOLS.has(t.name) && results.has(t.id))
        .map((t) => results.get(t.id));
      const end = Math.max(call.last, ...toolEnds);
      return {
        id: call.id,
        complete,
        model: call.model,
        effort: call.effort,
        extras: call.extras,
        branch: call.branch,
        agent: call.agent,
        at: call.at,
        input: call.input,
        cacheWrite5m: call.cacheWrite5m,
        cacheWrite1h: call.cacheWrite1h,
        cacheRead: call.cacheRead,
        output: call.output,
        webSearch: call.webSearch,
        webFetch: call.webFetch,
        apiMs: Math.max(0, call.last - call.start),
        activeMs: Math.max(0, end - call.start),
      };
    }),
  };
}
