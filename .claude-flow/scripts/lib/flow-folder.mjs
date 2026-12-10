// managed by the flow -- an update replaces this file
// The flow's folder in a project's root, and every place in it, each named once. A leaf module: it imports nothing,
// so any module can take its paths without a cycle.

export const FLOW_FOLDER = '.claude-flow';
export const RUNTIME_FOLDER = `${FLOW_FOLDER}/runtime`;
export const TICKETS_PATH = `${FLOW_FOLDER}/tickets`;
export const LOCAL_CONFIG_FILE = `${FLOW_FOLDER}/config.local.yaml`;
export const PROJECT_CONFIG_FILE = `${FLOW_FOLDER}/config.project.yaml`;
export const FLOW_VOCABULARY_FILE = `${FLOW_FOLDER}/config.flow.yaml`;
export const TICKETS_VOCABULARY_FILE = `${FLOW_FOLDER}/config.tickets.yaml`;
export const MANAGED_FILE = `${FLOW_FOLDER}/managed.json`;
// who owns each path of the flow's layout in a project, a file of the flow's
export const FLOW_README_FILE = `${FLOW_FOLDER}/README.md`;
export const HOOKS_FOLDER = `${FLOW_FOLDER}/hooks`;
export const SCRIPTS_FOLDER = `${FLOW_FOLDER}/scripts`;
export const BOARD_FOLDER = `${FLOW_FOLDER}/gui`;
export const RULES_FOLDER = `${FLOW_FOLDER}/rules/flow`;
export const SCHEMAS_FOLDER = `${FLOW_FOLDER}/schemas`;
export const PROJECT_RULES_FOLDER = `${FLOW_FOLDER}/rules/project`;

export const patternOf = (text) => String(text).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
