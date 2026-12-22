import { sanitizeTerminalText } from './sanitizeTerminalText.js';
import { STRINGS } from './strings.js';

const PROJECT_LABEL = 'com.docker.compose.project';
const SERVICE_LABEL = 'com.docker.compose.service';
const WORKING_DIR_LABEL = 'com.docker.compose.project.working_dir';
const CONFIG_FILES_LABEL = 'com.docker.compose.project.config_files';
const CONTAINER_NUMBER_LABEL = 'com.docker.compose.container-number';

const RUNNING_VERDICT_CODES = new Set([
  'running',
  'starting',
  'unhealthy',
  'restarting',
]);

/**
 * Own-property read that never consults the prototype chain.
 *
 * @param {unknown} obj
 * @param {string} key
 * @returns {unknown} the own value, or undefined
 */
function ownValue(obj, key) {
  if (obj === null || typeof obj !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/**
 * Sanitized, trimmed text from a value that must be a string.
 *
 * @param {unknown} value
 * @returns {string}
 */
function textOf(value) {
  if (typeof value !== 'string') return '';
  return sanitizeTerminalText(value).trim();
}

/**
 * Read a label as sanitized, trimmed text. Missing or non-string values
 * become null.
 *
 * @param {Object} labels
 * @param {string} key
 * @returns {string|null}
 */
function readTextLabel(labels, key) {
  const raw = ownValue(labels, key);
  return typeof raw === 'string' ? sanitizeTerminalText(raw).trim() : null;
}

/**
 * Parse comma-separated config file paths from the Compose label.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function parseConfigFiles(value) {
  if (typeof value !== 'string') return [];
  return value
    .split(',')
    .map((entry) => sanitizeTerminalText(entry).trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Parse the Compose container number label.
 *
 * @param {string|null} value
 * @returns {number|null}
 */
function parseContainerNumber(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

/**
 * @typedef {Object} ProjectInfo
 * @property {string} project - com.docker.compose.project
 * @property {string} service - com.docker.compose.service
 * @property {string|null} workingDir
 * @property {string[]} configFiles
 * @property {number|null} containerNumber - com.docker.compose.container-number
 */

/**
 * Extract the Compose project information from a container's labels.
 * Returns null when the container was not created by Compose.
 *
 * @param {Record<string,string>} labels
 * @returns {ProjectInfo|null}
 */
export function extractProjectInfo(labels) {
  if (labels === null || typeof labels !== 'object') return null;

  const project = readTextLabel(labels, PROJECT_LABEL);
  if (!project) return null;

  return {
    project,
    service: readTextLabel(labels, SERVICE_LABEL) ?? '',
    workingDir: readTextLabel(labels, WORKING_DIR_LABEL) || null,
    configFiles: parseConfigFiles(ownValue(labels, CONFIG_FILES_LABEL)),
    containerNumber: parseContainerNumber(
      readTextLabel(labels, CONTAINER_NUMBER_LABEL)
    ),
  };
}

/**
 * Display name of a container's service: its Compose service, then its
 * sanitized container name, then the generic fallback.
 *
 * @param {Object|null|undefined} container
 * @returns {string}
 */
export function serviceNameOf(container) {
  const info = extractProjectInfo(ownValue(container, 'labels'));
  if (info && info.service) return info.service;
  const name = textOf(ownValue(container, 'name'));
  return name || STRINGS.projects.unknownService;
}

/**
 * Deterministic lexicographic comparison (not locale-dependent).
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Service name used for sorting; missing service sorts as ''.
 *
 * @param {Object} container
 * @returns {string}
 */
function serviceSortName(container) {
  const info = extractProjectInfo(ownValue(container, 'labels'));
  return info ? info.service : '';
}

/**
 * Container id as a comparable string.
 *
 * @param {Object} container
 * @returns {string}
 */
function containerId(container) {
  const id = ownValue(container, 'id');
  if (typeof id === 'string') return id;
  if (typeof id === 'number') return String(id);
  return '';
}

/**
 * Order containers inside a project by service, then container name, then id.
 *
 * @param {Object} a
 * @param {Object} b
 * @returns {number}
 */
function compareProjectContainers(a, b) {
  return (
    compareStrings(serviceSortName(a), serviceSortName(b)) ||
    compareStrings(textOf(ownValue(a, 'name')), textOf(ownValue(b, 'name'))) ||
    compareStrings(containerId(a), containerId(b))
  );
}

/**
 * @typedef {Object} Project
 * @property {string} name
 * @property {string|null} workingDir
 * @property {string[]} configFiles
 * @property {Array<Object>} containers - Sorted by service
 */

/**
 * Group a list of containers by Compose project.
 * Projects come sorted by name; loose containers keep their input order.
 *
 * @param {Array<Object>} containers
 * @returns {{ projects: Project[], loose: Array<Object> }}
 */
export function groupByProject(containers) {
  if (!Array.isArray(containers)) return { projects: [], loose: [] };

  const byName = new Map();
  const loose = [];

  for (const container of containers) {
    if (container === null || typeof container !== 'object') continue;
    const info = extractProjectInfo(ownValue(container, 'labels'));
    if (!info) {
      loose.push(container);
      continue;
    }

    let project = byName.get(info.project);
    if (!project) {
      project = {
        name: info.project,
        workingDir: null,
        configFiles: [],
        containers: [],
      };
      byName.set(info.project, project);
    }

    if (project.workingDir === null && info.workingDir !== null) {
      project.workingDir = info.workingDir;
    }
    if (project.configFiles.length === 0 && info.configFiles.length > 0) {
      project.configFiles = info.configFiles;
    }
    project.containers.push(container);
  }

  const projects = [...byName.values()];
  for (const project of projects) {
    project.containers.sort(compareProjectContainers);
  }
  projects.sort((a, b) => compareStrings(a.name, b.name));

  return { projects, loose };
}

/**
 * Whether a container counts as running for the project summary.
 * Uses the Docker state when it is a string; otherwise falls back to the
 * health verdict code.
 *
 * @param {Object} container
 * @param {Object|undefined} verdict
 * @returns {boolean}
 */
function isRunningContainer(container, verdict) {
  const state = ownValue(container, 'state');
  if (typeof state === 'string') return state === 'running';
  return RUNNING_VERDICT_CODES.has(ownValue(verdict, 'code'));
}

/**
 * @typedef {Object} ProjectSummary
 * @property {'up'|'partial'|'failing'|'down'} state
 * @property {number} running
 * @property {number} total
 * @property {string[]} failingServices - Names of the services in failure
 * @property {string} headline - '3 of 3 running', '1 of 3 running · db failed'
 */

/**
 * Headline text for a project summary.
 *
 * @param {ProjectSummary['state']} state
 * @param {number} running
 * @param {number} total
 * @param {string[]} failingServices
 * @returns {string}
 */
function projectHeadline(state, running, total, failingServices) {
  if (state === 'failing') {
    return STRINGS.projects.summary.failing(
      running,
      total,
      failingServices.join(', ')
    );
  }
  if (state === 'down') return STRINGS.projects.summary.down();
  if (state === 'up') return STRINGS.projects.summary.up(running, total);
  return STRINGS.projects.summary.partial(running, total);
}

/**
 * Summarize a project's state from the verdicts of its containers.
 *
 * @param {Project} project
 * @param {Map<string, import('./health.js').HealthVerdict>} [health]
 * @returns {ProjectSummary}
 */
export function summarizeProject(project, health) {
  const containers = Array.isArray(ownValue(project, 'containers'))
    ? ownValue(project, 'containers')
    : [];
  const healthMap =
    health !== null &&
    typeof health === 'object' &&
    typeof health.get === 'function'
      ? health
      : null;

  const total = containers.length;
  let running = 0;
  let allOk = true;
  const failingServices = [];
  const seenFailures = new Set();

  for (const container of containers) {
    const verdict =
      healthMap && container !== null && typeof container === 'object'
        ? healthMap.get(ownValue(container, 'id'))
        : undefined;

    if (isRunningContainer(container, verdict)) {
      running += 1;
    }

    const level = ownValue(verdict, 'level');
    if (level === 'fail') {
      const service = serviceNameOf(container);
      if (!seenFailures.has(service)) {
        seenFailures.add(service);
        failingServices.push(service);
      }
    } else if (verdict !== undefined && verdict !== null && level !== 'ok') {
      allOk = false;
    }
  }

  let state;
  if (failingServices.length > 0) {
    state = 'failing';
  } else if (total > 0 && running === total && allOk) {
    state = 'up';
  } else if (running > 0) {
    state = 'partial';
  } else {
    state = 'down';
  }

  return {
    state,
    running,
    total,
    failingServices,
    headline: projectHeadline(state, running, total, failingServices),
  };
}

/**
 * Build a flattened service row.
 *
 * @param {Object} container
 * @param {Project|null} project
 * @param {boolean} isLoose
 * @returns {Object}
 */
function serviceRow(container, project, isLoose) {
  return {
    kind: 'service',
    id: `container:${containerId(container)}`,
    container,
    service: serviceNameOf(container),
    project,
    loose: isLoose,
  };
}

/**
 * Flatten projects and loose containers into navigable rows, respecting the
 * collapsed project set.
 *
 * @param {Array<Project>} projects
 * @param {Array<Object>} loose
 * @param {Set<string>} collapsedSet
 * @returns {Array<Object>}
 */
export function flattenProjectRows(projects, loose, collapsedSet) {
  if (!Array.isArray(projects)) return [];
  const collapsed = collapsedSet instanceof Set ? collapsedSet : new Set();
  const rows = [];

  for (const project of projects) {
    if (project === null || typeof project !== 'object') continue;
    const rawName = ownValue(project, 'name');
    const name = typeof rawName === 'string' ? rawName : '';
    rows.push({ kind: 'project', id: `project:${name}`, project });

    if (collapsed.has(name)) continue;
    const containers = Array.isArray(ownValue(project, 'containers'))
      ? ownValue(project, 'containers')
      : [];
    for (const container of containers) {
      rows.push(serviceRow(container, project, false));
    }
  }

  const looseContainers = Array.isArray(loose) ? loose : [];
  if (looseContainers.length > 0) {
    rows.push({
      kind: 'separator',
      id: null,
      label: STRINGS.projects.loose,
    });
    for (const container of looseContainers) {
      rows.push(serviceRow(container, null, true));
    }
  }

  return rows;
}
