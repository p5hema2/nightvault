// managed by the flow -- an update replaces this file
import { spawnSync } from 'node:child_process';

export const NODE_MINIMUM = Object.freeze({ major: 22, minor: 15 });
const ALLOWED_PERMISSIONS = Object.freeze(['ADMIN', 'MAINTAIN', 'WRITE']);
const REPO_FIELDS = 'nameWithOwner,squashMergeAllowed,rebaseMergeAllowed,viewerPermission';

export function nodeTooOld(version = process.versions.node) {
  const [major = 0, minor = 0] = String(version).split('.').map((part) => Number.parseInt(part, 10) || 0);
  return major < NODE_MINIMUM.major || (major === NODE_MINIMUM.major && minor < NODE_MINIMUM.minor);
}

const OWNER_REPO = /^([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/;
const URL_FORM = /^(?:https?|ssh):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(.+)$/i;
const SCP_FORM = /^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)(.+)$/;

export function sshHostname(host) {
  const run = spawnSync('ssh', ['-G', '--', host], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  if (run.error || run.status !== 0) return host;
  return /^hostname\s+(\S+)/im.exec(run.stdout)?.[1] ?? host;
}

const canonicalHost = (host) => (host.toLowerCase() === 'ssh.github.com' ? 'github.com' : host);

function sshHostOf(literal, resolveHost) {
  if (literal.toLowerCase() === 'github.com') return literal;
  const named = resolveHost(literal) || literal;
  return /^[\d.]+$|:/.test(named) ? literal : named;
}

export function githubRepoOf(url, { resolveHost = sshHostname } = {}) {
  const text = String(url ?? '').trim();
  if (!text) return null;
  const web = /^https?:/i.test(text);
  const parts = URL_FORM.exec(text) ?? (text.includes('://') ? null : SCP_FORM.exec(text));
  if (!parts) return null;
  const path = OWNER_REPO.exec(parts[2]);
  if (!path) return null;
  const host = canonicalHost(web ? parts[1] : sshHostOf(parts[1], resolveHost));
  return `${host}/${path[1]}/${path[2]}`;
}

const first = (text) => String(text ?? '').split('\n').find((line) => line.trim())?.trim() ?? '';

export function rawOriginUrl(root) {
  const run = spawnSync('git', ['config', '--get', 'remote.origin.url'], { cwd: root, encoding: 'utf8' });
  return run.error || run.status !== 0 ? null : run.stdout.trim() || null;
}

export function missingPrerequisites(root, { gh, nodeVersion = process.versions.node, originUrl = rawOriginUrl(root), resolveHost } = {}) {
  const items = [];
  if (nodeTooOld(nodeVersion)) items.push(`Node ${nodeVersion} is older than ${NODE_MINIMUM.major}.${NODE_MINIMUM.minor} (install Node ${NODE_MINIMUM.major}.${NODE_MINIMUM.minor} or later)`);
  const repo = originUrl ? githubRepoOf(originUrl, resolveHost ? { resolveHost } : {}) : null;
  const host = repo?.split('/')[0] ?? null;
  let usable = true;
  const auth = gh(host ? ['auth', 'status', '--hostname', host] : ['auth', 'status'], { cwd: root });
  if (auth.missing) {
    items.push('gh is missing (install the GitHub CLI)');
    usable = false;
  } else if (!auth.ok) {
    items.push(host ? `gh is not logged in to ${host} (gh auth login --hostname ${host})` : 'gh is not logged in (gh auth login)');
    usable = false;
  }
  if (!originUrl) {
    items.push('the repository has no origin remote (git remote add origin <GitHub URL>)');
    return items;
  }
  if (!repo) {
    items.push(`origin (${originUrl}) is no GitHub repository URL`);
    return items;
  }
  if (!usable) return items;
  const view = gh(['repo', 'view', repo, '--json', REPO_FIELDS], { cwd: root });
  let found = null;
  if (view.ok) {
    try {
      found = JSON.parse(view.stdout);
    } catch {
      found = null;
    }
  }
  if (!found || typeof found !== 'object') {
    items.push(`gh cannot read ${repo} (${view.ok ? 'its answer is no JSON' : first(view.stderr) || 'no reason given'})`);
    return items;
  }
  if (found.squashMergeAllowed === false) items.push(`squash merges are off on ${repo} (turn them on under Settings → General → Pull Requests)`);
  if (found.rebaseMergeAllowed === false) items.push(`rebase merges are off on ${repo} (turn them on under Settings → General → Pull Requests)`);
  if (!ALLOWED_PERMISSIONS.includes(found.viewerPermission)) items.push(`your gh account cannot push to ${repo}`);
  return items;
}

export function commandExists(command, args = ['-V']) {
  const run = spawnSync(command, args, { stdio: 'ignore' });
  return !run.error && run.status === 0;
}
