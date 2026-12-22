import fs from 'node:fs';
import path from 'node:path';
import { sanitizeTerminalText } from './sanitizeTerminalText.js';
import { findComposeFile } from './composeService.js';
import { STRINGS } from './strings.js';

const PROJECT_LABEL = 'com.docker.compose.project';
const SERVICE_LABEL = 'com.docker.compose.service';
const WORKING_DIR_LABEL = 'com.docker.compose.project.working_dir';
const CONFIG_FILES_LABEL = 'com.docker.compose.project.config_files';
const ENVIRONMENT_FILE_LABEL = 'com.docker.compose.project.environment_file';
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
 * Parse comma-separated file paths from a Compose label.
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
 * @property {string[]} environmentFiles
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
    environmentFiles: parseConfigFiles(
      ownValue(labels, ENVIRONMENT_FILE_LABEL)
    ),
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
 * @property {string[]} environmentFiles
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
        environmentFiles: [],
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
    if (
      project.environmentFiles.length === 0 &&
      info.environmentFiles.length > 0
    ) {
      project.environmentFiles = info.environmentFiles;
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
 * @property {'up'|'partial'|'failing'|'down'|'never'} state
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
  if (state === 'never') return STRINGS.projects.summary.never();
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
  if (ownValue(project, 'source') === 'disk') {
    return {
      state: 'never',
      running: 0,
      total: 0,
      failingServices: [],
      headline: STRINGS.projects.summary.never(),
    };
  }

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
 * collapsed project set. Disk projects (no containers yet) go in their own
 * section after the loose containers, each with a detail row.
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

  const labelProjects = [];
  const diskProjects = [];
  for (const project of projects) {
    if (project === null || typeof project !== 'object') continue;
    if (ownValue(project, 'source') === 'disk') {
      diskProjects.push(project);
    } else {
      labelProjects.push(project);
    }
  }

  for (const project of labelProjects) {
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

  if (diskProjects.length > 0) {
    rows.push({
      kind: 'separator',
      id: null,
      label: STRINGS.projects.inThisFolder,
    });
    for (const project of diskProjects) {
      const rawName = ownValue(project, 'name');
      const name = typeof rawName === 'string' ? rawName : '';
      rows.push({ kind: 'project', id: `project:${name}`, project });
      rows.push({ kind: 'project-detail', id: null, project });
    }
  }

  return rows;
}

/**
 * Whether a value carries a control character, including NUL.
 *
 * @param {string} value
 * @returns {boolean}
 */
function hasControlChars(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/**
 * Canonical path via realpath, falling back to path.resolve.
 *
 * @param {string} value
 * @returns {Promise<string>}
 */
async function canonicalPath(value) {
  try {
    return await fs.promises.realpath(value);
  } catch {
    return path.resolve(value);
  }
}

/**
 * @param {string} value
 * @returns {Promise<boolean>}
 */
async function isExistingDir(value) {
  try {
    return (await fs.promises.stat(value)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @typedef {Object} DiskProject
 * @property {string} name
 * @property {'disk'} source
 * @property {boolean} hasContainers - false → "never started"
 * @property {Object} file - Result of findComposeFile
 * @property {string[]} services
 * @property {string|null} error
 * @property {string} workingDir
 * @property {string[]} configFiles
 * @property {string[]} environmentFiles
 * @property {Array<Object>} containers
 * @property {string} realPath
 */

/**
 * Discover Compose projects in the current directory and in the known
 * working_dir values, without recursing, and merge them after the label
 * projects. Projects already shown by labels (including via a symlink) are
 * not duplicated. Broken Compose files are kept with their error.
 *
 * @param {Array<Project>} labelProjects
 * @param {string} cwd
 * @returns {Promise<{ merged: Array<Project|DiskProject> }>}
 */
export async function discoverDiskProjects(labelProjects, cwd) {
  const labels = Array.isArray(labelProjects)
    ? labelProjects.filter(
        (project) => project !== null && typeof project === 'object'
      )
    : [];

  const candidateDirs = [];
  if (typeof cwd === 'string' && cwd.length > 0 && !hasControlChars(cwd)) {
    candidateDirs.push(cwd);
  }
  for (const label of labels) {
    const workingDir = ownValue(label, 'workingDir');
    if (
      typeof workingDir === 'string' &&
      workingDir.length > 0 &&
      path.isAbsolute(workingDir) &&
      !hasControlChars(workingDir)
    ) {
      candidateDirs.push(workingDir);
    }
  }

  const labelNames = new Set();
  const labelConfigPaths = new Set();
  const labelDirNamePairs = new Set();
  for (const label of labels) {
    const rawName = ownValue(label, 'name');
    const name = typeof rawName === 'string' ? rawName : '';
    if (name.length > 0) labelNames.add(name);

    const configFiles = ownValue(label, 'configFiles');
    if (Array.isArray(configFiles)) {
      for (const file of configFiles) {
        if (typeof file !== 'string' || file.length === 0) continue;
        labelConfigPaths.add(await canonicalPath(file));
      }
    }

    const workingDir = ownValue(label, 'workingDir');
    if (
      name.length > 0 &&
      typeof workingDir === 'string' &&
      workingDir.length > 0 &&
      path.isAbsolute(workingDir) &&
      !hasControlChars(workingDir)
    ) {
      const canonicalDir = await canonicalPath(workingDir);
      labelDirNamePairs.add(`${name}\u0000${canonicalDir}`);
    }
  }

  const seenDirs = new Set();
  const scanDirs = [];
  for (const candidate of candidateDirs) {
    if (!(await isExistingDir(candidate))) continue;
    const canonical = await canonicalPath(candidate);
    if (seenDirs.has(canonical)) continue;
    seenDirs.add(canonical);
    scanDirs.push(canonical);
  }

  const disks = [];
  const seenDiskNames = new Set();
  for (const dir of scanDirs) {
    let file = null;
    try {
      file = await findComposeFile(dir);
    } catch {
      file = null;
    }
    if (!file) continue;

    const realPath = await canonicalPath(file.path);
    const canonicalDir = await canonicalPath(file.dir ?? dir);
    const name = typeof file.projectName === 'string' ? file.projectName : '';
    if (labelNames.has(name)) continue;
    if (labelConfigPaths.has(realPath)) continue;
    if (labelDirNamePairs.has(`${name}\u0000${canonicalDir}`)) continue;
    if (seenDiskNames.has(name)) continue;
    seenDiskNames.add(name);

    disks.push({
      name,
      source: 'disk',
      hasContainers: false,
      file,
      services: Array.isArray(file.services) ? [...file.services] : [],
      error: file.error ?? null,
      workingDir: file.dir,
      configFiles: [file.path],
      environmentFiles: [],
      containers: [],
      realPath,
    });
  }

  disks.sort((a, b) => compareStrings(a.name, b.name));
  return { merged: [...labels, ...disks] };
}

/**
 * Resolve a path for pure comparisons, without touching the filesystem.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
function resolvedPath(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    return path.resolve(value);
  } catch {
    return null;
  }
}

/**
 * Merge label projects with disk projects, dropping any disk project that
 * matches a current label project by name or by resolved config file path.
 * Pure: performs no filesystem scan. Duplicate disk names keep the first.
 *
 * @param {Array<Project>} labelProjects
 * @param {Array<DiskProject>} diskProjects
 * @returns {Array<Project|DiskProject>}
 */
export function mergeProjectLists(labelProjects, diskProjects) {
  const labels = Array.isArray(labelProjects)
    ? labelProjects.filter(
        (project) => project !== null && typeof project === 'object'
      )
    : [];

  const labelNames = new Set();
  const labelPaths = new Set();
  for (const label of labels) {
    const rawName = ownValue(label, 'name');
    if (typeof rawName === 'string' && rawName.length > 0) {
      labelNames.add(rawName);
    }
    const configFiles = ownValue(label, 'configFiles');
    if (!Array.isArray(configFiles)) continue;
    for (const file of configFiles) {
      const resolved = resolvedPath(file);
      if (resolved !== null) labelPaths.add(resolved);
    }
  }

  const disksInput = Array.isArray(diskProjects) ? diskProjects : [];
  const mergedDisks = [];
  const seenNames = new Set();

  for (const disk of disksInput) {
    if (disk === null || typeof disk !== 'object') continue;
    const rawName = ownValue(disk, 'name');
    const name = typeof rawName === 'string' ? rawName : '';
    if (name.length > 0 && labelNames.has(name)) continue;
    if (name.length > 0 && seenNames.has(name)) continue;

    const file = ownValue(disk, 'file');
    const candidates = [
      resolvedPath(ownValue(disk, 'realPath')),
      resolvedPath(ownValue(file, 'path')),
    ];
    let matchesLabelPath = false;
    for (const candidate of candidates) {
      if (candidate !== null && labelPaths.has(candidate)) {
        matchesLabelPath = true;
        break;
      }
    }
    if (matchesLabelPath) continue;

    if (name.length > 0) seenNames.add(name);
    mergedDisks.push(disk);
  }

  return [...labels, ...mergedDisks];
}
