// managed by the flow -- an update replaces this file
export const FALLBACK_BASE = 'master';
export const MARKER_BASE_BEFORE = 'master';
export const REMOTE = 'origin';
export const RED_MARK_FILE = 'MASTER-RED.json';

const BRANCH_NAME = /^(?![-/])(?!.*\.\.)(?!.*\/\/)(?!.*\.lock(?:\/|$))(?!.*\/\.)(?!\.)[A-Za-z0-9._/+-]+(?<![./])$/;

export const isBranchName = (name) => typeof name === 'string' && name !== 'HEAD' && BRANCH_NAME.test(name);
