import fs from 'node:fs';
import path from 'node:path';
import { sanitizeTerminalText } from './sanitizeTerminalText.js';
import { findComposeFile, probeComposeConfig } from './composeService.js';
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
 * Read a label as sanitized, trimmed display text. Missing or non-string
 * values become null. Only for display-facing fields such as service names.
 *
 * @param {Object} labels
 * @param {string} key
 * @returns {string|null}
 */
function readDisplayLabel(labels, key) {
  const raw = ownValue(labels, key);
  return typeof raw === 'string' ? sanitizeTerminalText(raw).trim() : null;
}

/**
 * Read a label as its raw string value, without sanitizing or trimming.
 * Missing or non-string values become null.
 *
 * @param {Object} labels
 * @param {string} key
 * @returns {string|null}
 */
function readRawLabel(labels, key) {
  const raw = ownValue(labels, key);
  return typeof raw === 'string' ? raw : null;
}

/**
 * Parse comma-separated file paths from a Compose label. Kept entries are
 * raw; only entries that are entirely whitespace are dropped.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function parseConfigFiles(value) {
  if (typeof value !== 'string') return [];
  return value.split(',').filter((entry) => entry.trim().length > 0);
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
 * Project name, workingDir and file lists keep their raw label values so
 * validation and execution never act on a sanitized alias of another
 * project. Only display-facing fields such as service are sanitized here.
 *
 * @param {Record<string,string>} labels
 * @returns {ProjectInfo|null}
 */
export function extractProjectInfo(labels) {
  if (labels === null || typeof labels !== 'object') return null;

  const project = readRawLabel(labels, PROJECT_LABEL);
  if (typeof project !== 'string' || project.trim().length === 0) return null;

  const rawWorkingDir = readRawLabel(labels, WORKING_DIR_LABEL);
  const workingDir =
    typeof rawWorkingDir === 'string' && rawWorkingDir.trim().length > 0
      ? rawWorkingDir
      : null;

  return {
    project,
    service: readDisplayLabel(labels, SERVICE_LABEL) ?? '',
    workingDir,
    configFiles: parseConfigFiles(ownValue(labels, CONFIG_FILES_LABEL)),
    environmentFiles: parseConfigFiles(
      ownValue(labels, ENVIRONMENT_FILE_LABEL)
    ),
    containerNumber: parseContainerNumber(
      readDisplayLabel(labels, CONTAINER_NUMBER_LABEL)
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
 * Display projection of a project for rows: its name is sanitized for
 * rendering, while the raw label name is kept in `projectName` so validation
 * and execution never act on a sanitized alias of another project. Projects
 * whose name is already display-safe keep their identity.
 *
 * @param {Object} project
 * @returns {Object}
 */
function displayProjectOf(project) {
  const rawName = ownValue(project, 'name');
  if (typeof rawName !== 'string' || rawName.length === 0) return project;
  const safeName = sanitizeTerminalText(rawName);
  if (typeof safeName !== 'string' || safeName === rawName) return project;
  const copy = { ...project, name: safeName };
  if (!Object.prototype.hasOwnProperty.call(project, 'projectName')) {
    copy.projectName = rawName;
  }
  return copy;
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
    const displayProject = displayProjectOf(project);
    rows.push({
      kind: 'project',
      id: `project:${name}`,
      project: displayProject,
    });

    if (collapsed.has(name)) continue;
    const containers = Array.isArray(ownValue(project, 'containers'))
      ? ownValue(project, 'containers')
      : [];
    for (const container of containers) {
      rows.push(serviceRow(container, displayProject, false));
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
      const displayProject = displayProjectOf(project);
      rows.push({
        kind: 'project',
        id: `project:${name}`,
        project: displayProject,
      });
      rows.push({ kind: 'project-detail', id: null, project: displayProject });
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
 * @param {string} value
 * @returns {Promise<boolean>}
 */
async function isExistingFile(value) {
  try {
    return (await fs.promises.stat(value)).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isAbsolutePathString(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    path.isAbsolute(value) &&
    !hasControlChars(value)
  );
}

/**
 * @typedef {Object} DiskProject
 * @property {string} name
 * @property {'disk'} source
 * @property {boolean} hasContainers - false → "never started"
 * @property {'label'|'file'} identity - 'label' when remembered from a label project
 * @property {Object} file - Result of findComposeFile
 * @property {string[]} services
 * @property {string|null} error
 * @property {string|null} workingDir
 * @property {string[]} configFiles
 * @property {string[]} environmentFiles
 * @property {Array<Object>} containers
 * @property {string} realPath
 */

/**
 * Discover Compose projects in the current directory and in the known
 * working_dir values (labels and remembered identities), without recursing.
 * All discovered disk projects are returned, even when a label project
 * currently represents the same folder: duplicate hiding happens at render
 * time in mergeProjectLists. Duplicate directories and files are deduped by
 * realpath. Broken Compose files are kept with their error.
 *
 * @param {Array<Project>} labelProjects
 * @param {string} cwd
 * @param {Array<Object>} [rememberedProjects]
 * @returns {Promise<{ merged: Array<Project|DiskProject> }>}
 */
export async function discoverDiskProjects(
  labelProjects,
  cwd,
  rememberedProjects = []
) {
  const labels = Array.isArray(labelProjects)
    ? labelProjects.filter(
        (project) => project !== null && typeof project === 'object'
      )
    : [];
  const remembered = Array.isArray(rememberedProjects)
    ? rememberedProjects.filter(
        (identity) => identity !== null && typeof identity === 'object'
      )
    : [];

  const claimedDirs = new Set();
  const rememberedCandidates = [];
  const seenRememberedKeys = new Set();

  for (const identity of remembered) {
    const rawWorkingDir = ownValue(identity, 'workingDir');
    if (!isAbsolutePathString(rawWorkingDir)) continue;
    if (!(await isExistingDir(rawWorkingDir))) continue;

    const canonicalDir = await canonicalPath(rawWorkingDir);
    claimedDirs.add(canonicalDir);

    const rawName = ownValue(identity, 'name');
    if (
      typeof rawName !== 'string' ||
      rawName.length === 0 ||
      hasControlChars(rawName)
    ) {
      continue;
    }

    const configField = ownValue(identity, 'configFiles');
    if (!Array.isArray(configField) || configField.length === 0) continue;
    let configsValid = true;
    for (const configFile of configField) {
      if (
        !isAbsolutePathString(configFile) ||
        !(await isExistingFile(configFile))
      ) {
        configsValid = false;
        break;
      }
    }
    if (!configsValid) continue;

    let envField = ownValue(identity, 'environmentFiles');
    if (envField === undefined) envField = ownValue(identity, 'envFiles');
    let environmentFiles = [];
    if (envField !== undefined && envField !== null) {
      if (!Array.isArray(envField)) continue;
      let envsValid = true;
      for (const envFile of envField) {
        if (
          !isAbsolutePathString(envFile) ||
          !(await isExistingFile(envFile))
        ) {
          envsValid = false;
          break;
        }
      }
      if (!envsValid) continue;
      environmentFiles = envField.slice();
    }

    const configFiles = configField.slice();
    const identityKey = [
      rawName,
      rawWorkingDir,
      ...configFiles,
      '',
      ...environmentFiles,
    ].join('\u0000');
    if (seenRememberedKeys.has(identityKey)) continue;
    seenRememberedKeys.add(identityKey);

    rememberedCandidates.push({
      name: rawName,
      workingDir: rawWorkingDir,
      configFiles,
      environmentFiles,
    });
  }

  const candidateDirs = [];
  const addCandidate = (value) => {
    if (
      typeof value === 'string' &&
      value.length > 0 &&
      path.isAbsolute(value) &&
      !hasControlChars(value)
    ) {
      candidateDirs.push(value);
    }
  };

  addCandidate(cwd);
  for (const label of labels) {
    addCandidate(ownValue(label, 'workingDir'));
  }
  for (const identity of remembered) {
    addCandidate(ownValue(identity, 'workingDir'));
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
  const seenFiles = new Set();

  for (let i = rememberedCandidates.length - 1; i >= 0; i -= 1) {
    const identity = rememberedCandidates[i];
    const probe = await probeComposeConfig(identity.configFiles, {
      workingDir: identity.workingDir,
      envFiles: identity.environmentFiles,
    });
    const services = Array.isArray(probe.services)
      ? probe.services.slice()
      : [];
    const error = probe.error ?? null;
    const mainFile = identity.configFiles[0];
    const realPath = await canonicalPath(mainFile);
    disks.push({
      name: identity.name,
      source: 'disk',
      hasContainers: false,
      identity: 'label',
      file: {
        path: mainFile,
        dir: identity.workingDir,
        filename: path.basename(mainFile),
        projectName: identity.name,
        configFiles: identity.configFiles.slice(),
        services: services.slice(),
        error,
      },
      services: services.slice(),
      error,
      workingDir: identity.workingDir,
      configFiles: identity.configFiles.slice(),
      environmentFiles: identity.environmentFiles.slice(),
      containers: [],
      realPath,
    });
  }

  for (const dir of scanDirs) {
    if (claimedDirs.has(dir)) continue;

    let file = null;
    try {
      file = await findComposeFile(dir);
    } catch {
      file = null;
    }
    if (!file) continue;

    const realPath = await canonicalPath(file.path);
    if (seenFiles.has(realPath)) continue;
    seenFiles.add(realPath);

    const name = typeof file.projectName === 'string' ? file.projectName : '';
    const configFiles =
      Array.isArray(file.configFiles) && file.configFiles.length > 0
        ? file.configFiles.slice()
        : [file.path];
    disks.push({
      name,
      source: 'disk',
      hasContainers: false,
      identity: 'file',
      file,
      services: Array.isArray(file.services) ? [...file.services] : [],
      error: file.error ?? null,
      workingDir: file.dir,
      configFiles,
      environmentFiles: [],
      containers: [],
      realPath,
    });
  }

  disks.sort((a, b) => compareStrings(a.name, b.name));
  return { merged: [...labels, ...disks] };
}

/**
 * Canonical path via realpath, falling back to path.resolve. Used for
 * pure-ish comparisons at render time, including symlinked paths.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
function canonicalPathSync(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    return fs.realpathSync(value);
  } catch {
    try {
      return path.resolve(value);
    } catch {
      return null;
    }
  }
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function stringList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => typeof entry === 'string' && entry.length > 0);
}

/**
 * @param {unknown} rememberedProjects
 * @returns {Array<{name: string, workingDir: string|null, configFiles: string[], environmentFiles: string[]}>}
 */
function normalizeRememberedProjects(rememberedProjects) {
  if (!Array.isArray(rememberedProjects)) return [];
  const out = [];
  for (const entry of rememberedProjects) {
    if (entry === null || typeof entry !== 'object') continue;
    const rawName = ownValue(entry, 'name');
    if (typeof rawName !== 'string' || rawName.length === 0) continue;
    const rawWorkingDir = ownValue(entry, 'workingDir');
    const workingDir =
      typeof rawWorkingDir === 'string' && rawWorkingDir.length > 0
        ? rawWorkingDir
        : null;
    let envField = ownValue(entry, 'environmentFiles');
    if (envField === undefined) envField = ownValue(entry, 'envFiles');
    out.push({
      name: rawName,
      workingDir,
      configFiles: stringList(ownValue(entry, 'configFiles')),
      environmentFiles: stringList(envField),
    });
  }
  return out;
}

/**
 * @param {Object} disk
 * @returns {Set<string>}
 */
function diskPathCandidates(disk) {
  const file = ownValue(disk, 'file');
  const candidates = [
    ownValue(disk, 'realPath'),
    ownValue(file, 'path'),
    ...stringList(ownValue(disk, 'configFiles')),
  ];
  const paths = new Set();
  for (const value of candidates) {
    const canonical = canonicalPathSync(value);
    if (canonical !== null) paths.add(canonical);
  }
  return paths;
}

/**
 * @param {Object} disk
 * @returns {Set<string>}
 */
function diskNames(disk) {
  const names = new Set();
  const rawName = ownValue(disk, 'name');
  if (typeof rawName === 'string' && rawName.length > 0) names.add(rawName);
  const file = ownValue(disk, 'file');
  const fileProjectName = ownValue(file, 'projectName');
  if (typeof fileProjectName === 'string' && fileProjectName.length > 0) {
    names.add(fileProjectName);
  }
  return names;
}

/**
 * @param {Object} disk
 * @returns {string|null}
 */
function diskWorkingDir(disk) {
  const rawWorkingDir = ownValue(disk, 'workingDir');
  if (typeof rawWorkingDir === 'string' && rawWorkingDir.length > 0) {
    return rawWorkingDir;
  }
  const file = ownValue(disk, 'file');
  const fileDir = ownValue(file, 'dir');
  return typeof fileDir === 'string' && fileDir.length > 0 ? fileDir : null;
}

/**
 * Find the remembered identity for a disk project by canonical config file
 * path, or by canonical working_dir + project name. Later identities win.
 *
 * @param {Object} disk
 * @param {Array<Object>} remembered
 * @returns {Object|null}
 */
function rememberedMatchForDisk(disk, remembered) {
  if (remembered.length === 0) return null;
  const paths = diskPathCandidates(disk);
  const names = diskNames(disk);
  const rawDiskName = ownValue(disk, 'name');
  const diskName =
    typeof rawDiskName === 'string' && rawDiskName.length > 0
      ? rawDiskName
      : null;
  const canonicalDir = canonicalPathSync(diskWorkingDir(disk));

  const hasPathMatch = (identity) => {
    for (const configFile of identity.configFiles) {
      const canonical = canonicalPathSync(configFile);
      if (canonical !== null && paths.has(canonical)) return true;
    }
    return false;
  };
  const hasDirMatch = (identity) => {
    if (canonicalDir === null || identity.workingDir === null) return false;
    const identityDir = canonicalPathSync(identity.workingDir);
    return identityDir !== null && identityDir === canonicalDir;
  };

  // Prefer the remembered identity with the same raw name and location, so
  // projects sharing one config file with different -p names stay separate.
  if (diskName !== null) {
    for (let i = remembered.length - 1; i >= 0; i -= 1) {
      const identity = remembered[i];
      if (identity.name !== diskName) continue;
      if (hasPathMatch(identity) || hasDirMatch(identity)) return identity;
    }
  }
  // Legacy fallback: a single remembered identity matched by canonical file.
  for (let i = remembered.length - 1; i >= 0; i -= 1) {
    if (hasPathMatch(remembered[i])) return remembered[i];
  }
  for (let i = remembered.length - 1; i >= 0; i -= 1) {
    const identity = remembered[i];
    if (hasDirMatch(identity) && names.has(identity.name)) return identity;
  }
  return null;
}

/**
 * Return a disk project carrying the remembered label identity when one
 * matches; otherwise return the disk project unchanged. Never mutates input.
 *
 * @param {Object} disk
 * @param {Array<Object>} remembered
 * @returns {Object}
 */
function enrichDiskProject(disk, remembered) {
  const match = rememberedMatchForDisk(disk, remembered);
  if (!match) return disk;

  const file = ownValue(disk, 'file');
  const rawServices = ownValue(disk, 'services');
  const fileServices = ownValue(file, 'services');
  const services = Array.isArray(rawServices)
    ? rawServices.slice()
    : Array.isArray(fileServices)
      ? fileServices.slice()
      : [];
  const rawError = ownValue(disk, 'error');
  const error = rawError === undefined ? null : rawError;
  const rawRealPath = ownValue(disk, 'realPath');
  const filePath = ownValue(file, 'path');
  const realPath =
    typeof rawRealPath === 'string' && rawRealPath.length > 0
      ? rawRealPath
      : typeof filePath === 'string'
        ? filePath
        : '';

  return {
    name: match.name,
    source: 'disk',
    hasContainers: false,
    identity: 'label',
    file,
    services,
    error,
    workingDir: match.workingDir,
    configFiles: match.configFiles.slice(),
    environmentFiles: match.environmentFiles.slice(),
    containers: [],
    realPath,
  };
}

/**
 * Merge label projects with disk projects. Disk projects are enriched from
 * remembered label identities first, then any disk project matching a current
 * label project by name, canonical config file path, or canonical
 * working_dir + name is hidden at render time. Pure render helper (no scan);
 * never mutates inputs. Duplicate disk names keep the first.
 *
 * @param {Array<Project>} labelProjects
 * @param {Array<DiskProject>} diskProjects
 * @param {Array<Object>} [rememberedProjects]
 * @returns {Array<Project|DiskProject>}
 */
export function mergeProjectLists(
  labelProjects,
  diskProjects,
  rememberedProjects = []
) {
  const labels = Array.isArray(labelProjects)
    ? labelProjects.filter(
        (project) => project !== null && typeof project === 'object'
      )
    : [];
  const remembered = normalizeRememberedProjects(rememberedProjects);

  const labelNames = new Set();
  for (const label of labels) {
    const rawName = ownValue(label, 'name');
    if (typeof rawName === 'string' && rawName.length > 0) {
      labelNames.add(rawName);
    }
  }

  const disksInput = Array.isArray(diskProjects) ? diskProjects : [];
  const mergedDisks = [];
  const seenNames = new Set();

  for (const rawDisk of disksInput) {
    if (rawDisk === null || typeof rawDisk !== 'object') continue;
    const disk = enrichDiskProject(rawDisk, remembered);
    const rawName = ownValue(disk, 'name');
    const name = typeof rawName === 'string' ? rawName : '';

    // Hide a disk project only while a current label project has the same raw
    // name identity; different -p projects sharing one config file stay visible.
    if (name.length > 0 && labelNames.has(name)) continue;

    if (name.length > 0 && seenNames.has(name)) continue;
    if (name.length > 0) seenNames.add(name);
    mergedDisks.push(disk);
  }

  return [...labels, ...mergedDisks];
}
