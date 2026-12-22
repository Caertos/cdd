import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { TIMEOUTS } from './constants.js';
import { sanitizeTerminalText } from './sanitizeTerminalText.js';

const COMPOSE_FILENAMES = [
  'compose.yaml',
  'compose.yml',
  'docker-compose.yaml',
  'docker-compose.yml',
];

const OVERRIDE_FILENAMES = [
  'compose.override.yml',
  'compose.override.yaml',
  'docker-compose.override.yml',
  'docker-compose.override.yaml',
];

const PROJECT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const SAFE_DISPLAY_TOKEN = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** @type {Promise<{available: boolean, version: string|null, kind: 'plugin'|'standalone'|null}>|null} */
let availabilityPromise = null;

/** Active Compose children launched by runCompose. */
const activeComposeChildren = new Set();

/**
 * @typedef {Object} ComposeAvailability
 * @property {boolean} available
 * @property {string|null} version
 * @property {'plugin'|'standalone'|null} kind
 */

/**
 * @typedef {Object} ComposeFile
 * @property {string} path
 * @property {string} dir
 * @property {string} filename
 * @property {string[]} configFiles - Main file first, then override when present
 * @property {string} projectName
 * @property {string[]} services
 * @property {string|null} error
 */

/**
 * @typedef {Object} ResolvedComposeTarget
 * @property {boolean} ok
 * @property {string} reason
 * @property {'label'|'disk'} source
 * @property {'label'|'file'} identity - Whether the command carries a label identity
 * @property {string|null} projectName - Raw -p name when identity is 'label'
 * @property {string|null} workingDir
 * @property {string[]} configFiles - All -f files in order
 * @property {string[]} envFiles - All --env-file files in order
 */

/**
 * @typedef {Object} ComposePlanStep
 * @property {string} action
 * @property {string[]} args
 * @property {string} command
 * @property {string[]} spawnArgs
 * @property {string} display
 * @property {string|null} cwd
 * @property {ResolvedComposeTarget} target
 */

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
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isAbsoluteExistingFile(value) {
  if (!isNonEmptyString(value) || hasControlChars(value)) return false;
  if (!path.isAbsolute(value)) return false;
  try {
    return fs.statSync(value).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isAbsoluteExistingDir(value) {
  if (!isNonEmptyString(value) || hasControlChars(value)) return false;
  if (!path.isAbsolute(value)) return false;
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {unknown} file
 * @returns {string[]}
 */
function normalizeFileList(file) {
  if (typeof file === 'string') {
    return file.length > 0 ? [file] : [];
  }
  if (!Array.isArray(file)) return [];
  return file.filter((entry) => isNonEmptyString(entry));
}

/**
 * @param {unknown} files
 * @returns {string[]}
 */
function normalizeStringList(files) {
  if (!Array.isArray(files)) return [];
  return files.filter((entry) => isNonEmptyString(entry));
}

/**
 * Quote one token for shell-equivalent display. The value is not executed
 * through a shell; this is only what the user is shown.
 *
 * @param {string} token
 * @returns {string}
 */
function quoteDisplayToken(token) {
  const text = String(token);
  if (SAFE_DISPLAY_TOKEN.test(text)) return text;
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`');
  return `"${escaped}"`;
}

/**
 * @param {string} token
 * @returns {string}
 */
function displayToken(token) {
  return sanitizeTerminalText(quoteDisplayToken(token));
}

/**
 * Build the spawn command and the exact display from the same token list.
 *
 * @param {string[]} args
 * @param {Object} options
 * @param {'plugin'|'standalone'} [options.kind]
 * @param {string|null} [options.projectName]
 * @param {string[]} [options.configFiles]
 * @param {string[]} [options.envFiles]
 * @returns {{ command: string, spawnArgs: string[], display: string }}
 */
function buildInvocation(args, options = {}) {
  const kind = options.kind === 'standalone' ? 'standalone' : 'plugin';
  const command = kind === 'standalone' ? 'docker-compose' : 'docker';
  const spawnArgs = [];

  if (kind === 'plugin') spawnArgs.push('compose');
  if (isNonEmptyString(options.projectName)) {
    spawnArgs.push('-p', options.projectName);
  }
  for (const file of options.configFiles ?? []) {
    spawnArgs.push('-f', file);
  }
  for (const envFile of options.envFiles ?? []) {
    spawnArgs.push('--env-file', envFile);
  }
  for (const arg of Array.isArray(args) ? args : []) {
    spawnArgs.push(String(arg));
  }

  const display = [command, ...spawnArgs].map(displayToken).join(' ');
  return { command, spawnArgs, display };
}

/**
 * Build Compose CLI arguments that pass every config file with `-f` in order.
 *
 * @param {string[]} prefixArgs
 * @param {string[]} configFiles
 * @param {string[]} tailArgs
 * @returns {string[]}
 */
function composeConfigArgs(prefixArgs, configFiles, tailArgs) {
  const args = [...prefixArgs];
  for (const file of configFiles) {
    args.push('-f', file);
  }
  args.push(...tailArgs);
  return args;
}

/**
 * Kill a child's POSIX process group when possible, or the child itself.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @param {NodeJS.Signals} signal
 */
function signalChildGroup(child, signal) {
  if (!child || typeof child.pid !== 'number') return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall through to killing the direct child.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Best effort: the process may already be gone.
  }
}

/**
 * Run a short-lived probe and capture its output. Never rejects.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {Object} options
 * @param {typeof spawn} [options.spawnFn]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.cwd]
 * @returns {Promise<{ok: boolean, code: number|null, stdout: string, stderr: string, error: Error|null, timedOut: boolean}>}
 */
function runCapture(command, args, options = {}) {
  return new Promise((resolve) => {
    const spawnFn = options.spawnFn ?? spawn;
    const timeoutMs = options.timeoutMs ?? 0;
    const stdoutChunks = [];
    const stderrChunks = [];
    let child;
    let settled = false;
    let timedOut = false;
    let timer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(result);
    };

    const output = () => ({
      stdout: Buffer.concat(stdoutChunks).toString('utf8'),
      stderr: Buffer.concat(stderrChunks).toString('utf8'),
    });

    try {
      child = spawnFn(command, args, {
        cwd: options.cwd,
        env: options.env ?? process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      finish({
        ok: false,
        code: null,
        stdout: '',
        stderr: '',
        error,
        timedOut: false,
      });
      return;
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => stderrChunks.push(chunk));
    }

    child.on('error', (error) => {
      finish({
        ok: false,
        code: null,
        ...output(),
        error,
        timedOut,
      });
    });

    child.on('close', (code) => {
      finish({
        ok: !timedOut && code === 0,
        code,
        ...output(),
        error: timedOut ? new Error('Compose probe timed out') : null,
        timedOut,
      });
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        signalChildGroup(child, 'SIGKILL');
      }, timeoutMs);
    }
  });
}

/**
 * @param {unknown} raw
 * @returns {string|null}
 */
function parseVersion(raw) {
  const safe = sanitizeTerminalText(raw ?? '');
  if (typeof safe !== 'string') return null;
  const first = safe.trim().split(/\r?\n/)[0] ?? '';
  const trimmed = first.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^v/i, '');
}

/**
 * @param {Object} options
 * @returns {Promise<ComposeAvailability>}
 */
async function detectComposeAvailability(options = {}) {
  const env = options.env ?? process.env;
  const spawnFn = options.spawnFn ?? spawn;
  const timeoutMs = options.timeoutMs ?? TIMEOUTS.COMPOSE_CHECK;

  const plugin = await runCapture('docker', ['compose', 'version', '--short'], {
    env,
    spawnFn,
    timeoutMs,
  });
  if (plugin.ok) {
    return {
      available: true,
      version: parseVersion(plugin.stdout),
      kind: 'plugin',
    };
  }

  const standalone = await runCapture(
    'docker-compose',
    ['version', '--short'],
    { env, spawnFn, timeoutMs }
  );
  if (standalone.ok) {
    return {
      available: true,
      version: parseVersion(standalone.stdout),
      kind: 'standalone',
    };
  }

  return { available: false, version: null, kind: null };
}

/**
 * Check whether Docker Compose is available. The result is cached per session,
 * including an unavailable result.
 *
 * @param {Object} [options]
 * @param {typeof spawn} [options.spawnFn]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {number} [options.timeoutMs]
 * @param {boolean} [options.force]
 * @returns {Promise<ComposeAvailability>}
 */
export function checkComposeAvailability(options = {}) {
  if (options.force) availabilityPromise = null;
  if (!availabilityPromise) {
    availabilityPromise = detectComposeAvailability(options).catch(() => ({
      available: false,
      version: null,
      kind: null,
    }));
  }
  return availabilityPromise;
}

/**
 * Clear the cached Compose availability result (used by tests).
 */
export function resetComposeAvailabilityCache() {
  availabilityPromise = null;
}

/**
 * Remove a YAML comment outside quotes.
 *
 * @param {string} value
 * @returns {string}
 */
function stripYamlComment(value) {
  let quote = null;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quote) {
      if (quote === '"' && char === '\\') {
        i += 1;
      } else if (char === quote) {
        if (quote === "'" && value[i + 1] === "'") {
          i += 1;
        } else {
          quote = null;
        }
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '#' && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i);
    }
  }
  return value;
}

/**
 * @param {string} value
 * @returns {string}
 */
function unquoteYamlScalar(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (first === '"' && last === '"') {
      return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
    }
    if (first === "'" && last === "'") {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
  }
  return trimmed;
}

/**
 * Read a top-level `name:` from a Compose file without a YAML dependency.
 *
 * @param {string} filePath
 * @returns {Promise<string|null>}
 */
async function readTopLevelProjectName(filePath) {
  try {
    const content = await fs.promises.readFile(filePath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      if (!/^name\s*:/.test(line)) continue;
      const colon = line.indexOf(':');
      const rawValue = stripYamlComment(line.slice(colon + 1));
      const value = unquoteYamlScalar(rawValue).trim();
      if (value.length > 0) return value;
    }
  } catch {
    // An unreadable file falls back to the directory name.
  }
  return null;
}

/**
 * Compose-style project name derived from a directory basename.
 *
 * @param {string} basename
 * @returns {string}
 */
function normalizeProjectName(basename) {
  const normalized = String(basename)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '')
    .replace(/^[_-]+/, '');
  return normalized.length > 0 ? normalized : 'default';
}

/**
 * @param {Object} result
 * @param {number} timeoutMs
 * @returns {string}
 */
function configErrorText(result, timeoutMs) {
  let raw;
  if (result.timedOut) {
    raw = `Compose config timed out after ${timeoutMs} ms`;
  } else if (result.error && result.error.message) {
    raw = result.error.message;
  } else if (result.stderr && result.stderr.trim()) {
    raw = result.stderr;
  } else if (result.stdout && result.stdout.trim()) {
    raw = result.stdout;
  } else {
    raw = `Compose config exited with code ${result.code}`;
  }
  return sanitizeTerminalText(String(raw)).trim();
}

/**
 * @param {string} raw
 * @returns {{name: string|null, services: string[]}|null}
 */
function parseComposeConfigJson(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const name =
    typeof data.name === 'string' && data.name.length > 0 ? data.name : null;
  let services = [];
  if (
    data.services !== null &&
    typeof data.services === 'object' &&
    !Array.isArray(data.services)
  ) {
    services = Object.keys(data.services)
      .map((key) => sanitizeTerminalText(key).trim())
      .filter((key) => key.length > 0);
  }
  return { name, services };
}

/**
 * Find the Compose file in a directory by precedence, without recursing.
 * Reads project name and services from `config --format json`; if that probe
 * fails (non-zero, timeout, invalid JSON or spawn error) falls back to the
 * YAML top-level name / directory basename plus `config --services`. The
 * project is returned even when the config probe fails.
 *
 * @param {string} dir
 * @param {Object} [options]
 * @param {'plugin'|'standalone'} [options.kind]
 * @param {number} [options.timeoutMs]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof spawn} [options.spawnFn]
 * @returns {Promise<ComposeFile|null>}
 */
export async function findComposeFile(dir, options = {}) {
  if (!isNonEmptyString(dir) || hasControlChars(dir)) return null;
  const absDir = path.resolve(dir);

  let chosen = null;
  for (const filename of COMPOSE_FILENAMES) {
    const candidate = path.join(absDir, filename);
    try {
      const info = await fs.promises.stat(candidate);
      if (info.isFile()) {
        chosen = { filename, path: candidate };
        break;
      }
    } catch {
      // Try the next name in precedence order.
    }
  }
  if (!chosen) return null;

  let override = null;
  for (const filename of OVERRIDE_FILENAMES) {
    const candidate = path.join(absDir, filename);
    try {
      const info = await fs.promises.stat(candidate);
      if (info.isFile()) {
        override = { filename, path: candidate };
        break;
      }
    } catch {
      // Try the next override name in precedence order.
    }
  }
  const configFiles = override ? [chosen.path, override.path] : [chosen.path];

  const yamlName = await readTopLevelProjectName(chosen.path);
  const fallbackProjectName =
    yamlName ?? normalizeProjectName(path.basename(absDir));

  let kind = options.kind;
  if (!kind) {
    const availability = await checkComposeAvailability({
      env: options.env,
      spawnFn: options.spawnFn,
    });
    kind = availability.kind ?? 'plugin';
  }
  kind = kind === 'standalone' ? 'standalone' : 'plugin';

  const command = kind === 'standalone' ? 'docker-compose' : 'docker';
  const prefixArgs = kind === 'standalone' ? [] : ['compose'];
  const timeoutMs = options.timeoutMs ?? TIMEOUTS.COMPOSE_CONFIG_SERVICES;
  const env = {
    ...process.env,
    ...(options.env ?? {}),
    COMPOSE_ANSI: 'never',
    COMPOSE_PROGRESS: 'plain',
  };

  const jsonResult = await runCapture(
    command,
    composeConfigArgs(prefixArgs, configFiles, ['config', '--format', 'json']),
    {
      cwd: absDir,
      env,
      spawnFn: options.spawnFn,
      timeoutMs,
    }
  );

  let projectName = fallbackProjectName;
  let services = [];
  let error = null;

  const runServicesFallback = async () => {
    const fallbackResult = await runCapture(
      command,
      composeConfigArgs(prefixArgs, configFiles, ['config', '--services']),
      {
        cwd: absDir,
        env,
        spawnFn: options.spawnFn,
        timeoutMs,
      }
    );
    if (fallbackResult.ok) {
      services = fallbackResult.stdout
        .split(/\r?\n/)
        .map((line) => sanitizeTerminalText(line).trim())
        .filter((line) => line.length > 0);
      error = null;
    } else {
      services = [];
      error = configErrorText(fallbackResult, timeoutMs);
    }
  };

  if (jsonResult.ok) {
    const parsed = parseComposeConfigJson(jsonResult.stdout);
    if (parsed !== null) {
      if (parsed.name !== null) projectName = parsed.name;
      services = parsed.services;
    } else {
      await runServicesFallback();
    }
  } else if (jsonResult.timedOut) {
    error = configErrorText(jsonResult, timeoutMs);
  } else {
    await runServicesFallback();
  }

  return {
    path: chosen.path,
    dir: absDir,
    filename: chosen.filename,
    configFiles,
    projectName,
    services,
    error,
  };
}

/**
 * Probe Compose config for several files with one `config --format json` run,
 * passing every config file and env file in order. Never rejects.
 *
 * @param {string[]} configFiles
 * @param {Object} [options]
 * @param {string} [options.workingDir]
 * @param {string[]} [options.envFiles]
 * @param {'plugin'|'standalone'} [options.kind]
 * @param {number} [options.timeoutMs]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof spawn} [options.spawnFn]
 * @returns {Promise<{projectName: string|null, services: string[], error: string|null}>}
 */
export async function probeComposeConfig(configFiles, options = {}) {
  const files = normalizeFileList(configFiles);
  if (files.length === 0) {
    return {
      projectName: null,
      services: [],
      error: 'No Compose config files',
    };
  }
  const envFiles = normalizeStringList(options.envFiles);

  let kind = options.kind;
  if (!kind) {
    const availability = await checkComposeAvailability({
      env: options.env,
      spawnFn: options.spawnFn,
    });
    kind = availability.kind ?? 'plugin';
  }
  kind = kind === 'standalone' ? 'standalone' : 'plugin';

  const timeoutMs = options.timeoutMs ?? TIMEOUTS.COMPOSE_CONFIG_SERVICES;
  const env = {
    ...process.env,
    ...(options.env ?? {}),
    COMPOSE_ANSI: 'never',
    COMPOSE_PROGRESS: 'plain',
  };
  const invocation = buildInvocation(['config', '--format', 'json'], {
    kind,
    configFiles: files,
    envFiles,
  });
  const workingDir = options.workingDir;
  const cwd =
    isNonEmptyString(workingDir) && !hasControlChars(workingDir)
      ? workingDir
      : path.dirname(files[0]);

  const result = await runCapture(invocation.command, invocation.spawnArgs, {
    cwd,
    env,
    spawnFn: options.spawnFn,
    timeoutMs,
  });

  if (!result.ok) {
    return {
      projectName: null,
      services: [],
      error: configErrorText(result, timeoutMs),
    };
  }
  const parsed = parseComposeConfigJson(result.stdout);
  if (parsed === null) {
    return {
      projectName: null,
      services: [],
      error: 'Compose config returned invalid JSON',
    };
  }
  return {
    projectName: parsed.name,
    services: parsed.services,
    error: null,
  };
}

/**
 * Build the exact command shown to the user for Compose args.
 *
 * @param {string[]} args
 * @param {string|string[]|null|undefined} file
 * @param {Object} [options]
 * @param {'plugin'|'standalone'} [options.kind]
 * @param {string|null} [options.projectName]
 * @param {string[]} [options.envFiles]
 * @returns {string}
 */
export function describeCommand(args, file, options = {}) {
  const invocation = buildInvocation(Array.isArray(args) ? args : [], {
    kind: options.kind,
    projectName: options.projectName ?? null,
    configFiles: normalizeFileList(file),
    envFiles: normalizeStringList(options.envFiles),
  });
  return invocation.display;
}

/**
 * @param {string} reason
 * @param {'label'|'disk'} source
 * @returns {ResolvedComposeTarget}
 */
function invalidTarget(reason, source) {
  return {
    ok: false,
    reason,
    source,
    identity: source === 'label' ? 'label' : 'file',
    projectName: null,
    workingDir: null,
    configFiles: [],
    envFiles: [],
  };
}

/**
 * Validate a label-shaped identity (label project or remembered disk
 * project). Values are validated raw: control characters, non-pattern names,
 * relative or missing paths are rejected, never sanitized into another name.
 *
 * @param {Object} project
 * @param {'label'|'disk'} source
 * @returns {ResolvedComposeTarget}
 */
function resolveIdentityTarget(project, source) {
  const rawName = project.projectName ?? project.name ?? project.project;
  if (
    typeof rawName !== 'string' ||
    rawName.length === 0 ||
    hasControlChars(rawName) ||
    !PROJECT_NAME_PATTERN.test(rawName)
  ) {
    return invalidTarget('invalid-name', source);
  }

  const workingDir = project.workingDir;
  if (!isAbsoluteExistingDir(workingDir)) {
    return invalidTarget('invalid-working-dir', source);
  }

  const configFiles = project.configFiles;
  if (!Array.isArray(configFiles) || configFiles.length === 0) {
    return invalidTarget('invalid-config-file', source);
  }
  for (const file of configFiles) {
    if (!isAbsoluteExistingFile(file)) {
      return invalidTarget('invalid-config-file', source);
    }
  }

  let rawEnv;
  if (project.envFiles !== undefined) {
    rawEnv = project.envFiles;
  } else if (project.environmentFiles !== undefined) {
    rawEnv = project.environmentFiles;
  } else {
    rawEnv = undefined;
  }

  let envFiles = [];
  if (rawEnv !== undefined && rawEnv !== null) {
    if (!Array.isArray(rawEnv)) {
      return invalidTarget('invalid-env-file', source);
    }
    for (const envFile of rawEnv) {
      if (!isAbsoluteExistingFile(envFile)) {
        return invalidTarget('invalid-env-file', source);
      }
    }
    envFiles = rawEnv.slice();
  }

  return {
    ok: true,
    reason: '',
    source,
    identity: 'label',
    projectName: rawName,
    workingDir,
    configFiles: configFiles.slice(),
    envFiles,
  };
}

/**
 * Validate a default disk project (no remembered label identity): it acts on
 * its own file with `-f <path>` and the file directory as cwd, without -p or
 * --env-file.
 *
 * @param {Object} project
 * @returns {ResolvedComposeTarget}
 */
function resolveDiskTarget(project) {
  const fileField = project.file;
  const fileObject =
    fileField !== null && typeof fileField === 'object' ? fileField : null;
  const rawPath =
    typeof fileField === 'string'
      ? fileField
      : fileObject && typeof fileObject.path === 'string'
        ? fileObject.path
        : undefined;

  let rawConfigFiles;
  if (
    fileObject &&
    Array.isArray(fileObject.configFiles) &&
    fileObject.configFiles.length > 0
  ) {
    rawConfigFiles = fileObject.configFiles;
  } else if (
    Array.isArray(project.configFiles) &&
    project.configFiles.length > 0
  ) {
    rawConfigFiles = project.configFiles;
  } else if (isNonEmptyString(rawPath)) {
    rawConfigFiles = [rawPath];
  } else {
    rawConfigFiles = [];
  }

  if (rawConfigFiles.length === 0) {
    return invalidTarget('invalid-config-file', 'disk');
  }
  for (const candidate of rawConfigFiles) {
    if (!isAbsoluteExistingFile(candidate)) {
      return invalidTarget('invalid-config-file', 'disk');
    }
  }
  const mainPath = isNonEmptyString(rawPath) ? rawPath : rawConfigFiles[0];

  let rawDir;
  if (fileObject && fileObject.dir !== undefined) {
    rawDir = fileObject.dir;
  } else if (project.workingDir !== undefined) {
    rawDir = project.workingDir;
  } else {
    rawDir = path.dirname(mainPath);
  }

  if (!isAbsoluteExistingDir(rawDir)) {
    return invalidTarget('invalid-working-dir', 'disk');
  }

  const nameCandidates = [
    project.name,
    project.projectName,
    fileObject ? fileObject.projectName : null,
  ];
  let projectName = null;
  for (const candidate of nameCandidates) {
    if (
      typeof candidate === 'string' &&
      candidate.length > 0 &&
      !hasControlChars(candidate)
    ) {
      projectName = candidate;
      break;
    }
  }

  return {
    ok: true,
    reason: '',
    source: 'disk',
    identity: 'file',
    projectName,
    workingDir: rawDir,
    configFiles: rawConfigFiles.slice(),
    envFiles: [],
  };
}

/**
 * Validate a project (label or disk) before building or running any command.
 * Remembered disk projects (identity === 'label') are validated and keep the
 * same raw label identity; default disk projects act only on their file.
 *
 * @param {Object|null|undefined} project
 * @returns {ResolvedComposeTarget}
 */
export function resolveComposeTarget(project) {
  if (project === null || typeof project !== 'object') {
    return invalidTarget('no-project', 'label');
  }
  if (project.source === 'disk') {
    if (project.identity === 'label') {
      return resolveIdentityTarget(project, 'disk');
    }
    return resolveDiskTarget(project);
  }
  return resolveIdentityTarget(project, 'label');
}

const ACTION_STEPS = {
  up: [['up', '-d']],
  down: [['down']],
  restart: [['restart']],
  rebuild: [
    ['build', '--no-cache'],
    ['up', '-d', '--force-recreate'],
  ],
};

/**
 * Plan the commands for a Compose action. Never emits volume or orphan flags.
 *
 * @param {Object} project
 * @param {'up'|'down'|'restart'|'rebuild'} action
 * @param {Object} [options]
 * @param {'plugin'|'standalone'} [options.kind]
 * @returns {{ok: boolean, reason?: string, steps?: ComposePlanStep[], commands?: string[]}}
 */
export function planComposeAction(project, action, options = {}) {
  const target = resolveComposeTarget(project);
  if (!target.ok) return { ok: false, reason: target.reason };

  const actionSteps = ACTION_STEPS[action];
  if (!actionSteps) return { ok: false, reason: 'invalid-action' };

  const kind = options.kind === 'standalone' ? 'standalone' : 'plugin';
  const useIdentity = target.identity === 'label';
  const projectName = useIdentity ? target.projectName : null;
  const envFiles = useIdentity ? target.envFiles : [];

  const steps = actionSteps.map((actionArgs) => {
    const invocation = buildInvocation(actionArgs, {
      kind,
      projectName,
      configFiles: target.configFiles,
      envFiles,
    });
    return {
      action: actionArgs[0],
      args: actionArgs.slice(),
      command: invocation.command,
      spawnArgs: invocation.spawnArgs,
      display: invocation.display,
      cwd: target.workingDir,
      target,
    };
  });

  return {
    ok: true,
    steps,
    commands: steps.map((step) => step.display),
  };
}

/**
 * @param {unknown} value
 * @returns {value is ResolvedComposeTarget}
 */
function isResolvedTarget(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.ok === 'boolean' &&
    (value.source === 'label' || value.source === 'disk') &&
    (value.identity === undefined ||
      value.identity === 'label' ||
      value.identity === 'file') &&
    Array.isArray(value.configFiles) &&
    Object.prototype.hasOwnProperty.call(value, 'workingDir')
  );
}

/**
 * Build the spawn invocation for runCompose from its options.
 *
 * @param {string[]} args
 * @param {Object} options
 * @returns {{command: string, spawnArgs: string[], display: string, cwd: string}|{error: string}}
 */
function resolveRunInvocation(args, options) {
  const kind = options.kind === 'standalone' ? 'standalone' : 'plugin';

  if (options.project !== undefined && options.project !== null) {
    const target = isResolvedTarget(options.project)
      ? options.project
      : resolveComposeTarget(options.project);
    if (!target.ok) {
      return { error: `Invalid Compose target: ${target.reason}` };
    }
    const useIdentity =
      target.identity === 'label' ||
      (target.identity === undefined && target.source === 'label');
    const invocation = buildInvocation(args, {
      kind,
      projectName: useIdentity ? target.projectName : null,
      configFiles: target.configFiles,
      envFiles: useIdentity ? target.envFiles : [],
    });
    return {
      ...invocation,
      cwd: target.workingDir ?? process.cwd(),
    };
  }

  const configFiles = normalizeFileList(options.file);
  const cwd =
    typeof options.cwd === 'string' && options.cwd.length > 0
      ? options.cwd
      : configFiles.length > 0
        ? path.dirname(configFiles[0])
        : process.cwd();
  const invocation = buildInvocation(args, {
    kind,
    projectName:
      typeof options.projectName === 'string' ? options.projectName : null,
    configFiles,
    envFiles: normalizeStringList(options.envFiles),
  });
  return { ...invocation, cwd };
}

/**
 * Line reader that decodes UTF-8 incrementally and splits on CRLF, lone CR
 * and LF, sanitizing each emitted line.
 *
 * @param {'stdout'|'stderr'} streamName
 * @param {(line: string, stream: 'stdout'|'stderr') => void} onLine
 * @returns {{push: (chunk: Buffer|string) => void, end: () => void}}
 */
function createLineReader(streamName, onLine) {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let ended = false;

  const emit = (rawLine) => {
    if (rawLine.length === 0) return;
    const safe = sanitizeTerminalText(rawLine);
    if (typeof safe !== 'string' || safe.length === 0) return;
    onLine(safe, streamName);
  };

  const drain = (final) => {
    let start = 0;
    let index = 0;
    while (index < pending.length) {
      const char = pending[index];
      if (char === '\r') {
        if (index === pending.length - 1 && !final) break;
        emit(pending.slice(start, index));
        if (pending[index + 1] === '\n') {
          index += 2;
        } else {
          index += 1;
        }
        start = index;
      } else if (char === '\n') {
        emit(pending.slice(start, index));
        index += 1;
        start = index;
      } else {
        index += 1;
      }
    }
    if (final) {
      if (start < pending.length) emit(pending.slice(start));
      pending = '';
    } else {
      pending = pending.slice(start);
    }
  };

  return {
    push(chunk) {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      if (text.length === 0) return;
      pending += text;
      drain(false);
    },
    end() {
      if (ended) return;
      ended = true;
      pending += decoder.end();
      drain(true);
    },
  };
}

/**
 * Run a Compose command and stream its sanitized output line by line.
 *
 * @param {string[]} args
 * @param {Object} options
 * @param {string} [options.cwd]
 * @param {string|string[]|null} [options.file]
 * @param {Object} [options.project]
 * @param {'plugin'|'standalone'} [options.kind]
 * @param {(line: string, stream: 'stdout'|'stderr') => void} [options.onLine]
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.killGraceMs]
 * @param {number} [options.timeout]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {typeof spawn} [options.spawnFn]
 * @returns {Promise<{code: number|null, cancelled: boolean}>}
 */
export function runCompose(args, options = {}) {
  return new Promise((resolve) => {
    const signal = options.signal;
    if (signal && signal.aborted) {
      resolve({ code: null, cancelled: true });
      return;
    }

    const invocation = resolveRunInvocation(args, options);
    if (invocation.error) {
      const onLine =
        typeof options.onLine === 'function' ? options.onLine : () => {};
      onLine(sanitizeTerminalText(invocation.error), 'stderr');
      resolve({ code: null, cancelled: false });
      return;
    }

    const onLine =
      typeof options.onLine === 'function' ? options.onLine : () => {};
    const spawnFn = options.spawnFn ?? spawn;
    const killGraceMs =
      typeof options.killGraceMs === 'number' && options.killGraceMs >= 0
        ? options.killGraceMs
        : TIMEOUTS.COMPOSE_KILL_GRACE;
    const env = {
      ...process.env,
      ...(options.env ?? {}),
      COMPOSE_ANSI: 'never',
      COMPOSE_PROGRESS: 'plain',
    };

    let child;
    try {
      child = spawnFn(invocation.command, invocation.spawnArgs, {
        cwd: invocation.cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      onLine(
        sanitizeTerminalText(
          `Failed to start Compose: ${error?.message ?? String(error)}`
        ),
        'stderr'
      );
      resolve({ code: null, cancelled: false });
      return;
    }

    activeComposeChildren.add(child);

    const stdoutReader = createLineReader('stdout', onLine);
    const stderrReader = createLineReader('stderr', onLine);
    let settled = false;
    let cancelled = false;
    let killStarted = false;
    let killTimer = null;
    let timeoutTimer = null;

    const cleanup = () => {
      activeComposeChildren.delete(child);
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const stopProcessGroup = () => {
      if (settled || killStarted) return;
      killStarted = true;
      signalChildGroup(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        killTimer = null;
        if (!settled) signalChildGroup(child, 'SIGKILL');
      }, killGraceMs);
    };

    function onAbort() {
      if (settled) return;
      cancelled = true;
      stopProcessGroup();
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk) => stdoutReader.push(chunk));
      child.stdout.on('end', () => stdoutReader.end());
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => stderrReader.push(chunk));
      child.stderr.on('end', () => stderrReader.end());
    }

    child.on('error', (error) => {
      if (settled) return;
      const message = `Failed to start Compose: ${error?.message ?? String(error)}`;
      onLine(sanitizeTerminalText(message), 'stderr');
      finish({ code: null, cancelled: false });
    });

    child.on('close', (code) => {
      stdoutReader.end();
      stderrReader.end();
      finish({ code: cancelled ? null : code, cancelled });
    });

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (typeof options.timeout === 'number' && options.timeout > 0) {
      timeoutTimer = setTimeout(() => {
        timeoutTimer = null;
        if (settled) return;
        cancelled = true;
        stopProcessGroup();
      }, options.timeout);
    }
  });
}

/**
 * Best-effort synchronous cleanup of all active Compose process groups.
 * Used on exit and by tests to leave no orphans behind.
 */
export function terminateActiveComposeProcessesSync() {
  for (const child of activeComposeChildren) {
    if (!child) continue;
    if (process.platform !== 'win32' && typeof child.pid === 'number') {
      try {
        process.kill(-child.pid, 'SIGKILL');
        continue;
      } catch {
        // Fall through to killing the direct child.
      }
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // Best effort: the process may already be gone.
    }
  }
}

/**
 * @param {string|string[]|Object} target
 * @param {Object} options
 * @returns {Object}
 */
function wrapperOptions(target, options) {
  if (typeof target === 'string' || Array.isArray(target)) {
    return { ...options, file: target };
  }
  if (target !== null && typeof target === 'object') {
    return { ...options, project: target };
  }
  return { ...options };
}

/** @param {string|string[]|Object} target @param {Object} [options] */
export function composeUp(target, options = {}) {
  return runCompose(['up', '-d'], wrapperOptions(target, options));
}

/** @param {string|string[]|Object} target @param {Object} [options] */
export function composeDown(target, options = {}) {
  return runCompose(['down'], wrapperOptions(target, options));
}

/** @param {string|string[]|Object} target @param {Object} [options] */
export function composeRestart(target, options = {}) {
  return runCompose(['restart'], wrapperOptions(target, options));
}

/**
 * Build without cache, then recreate. The second step only runs when the
 * first one finishes successfully.
 *
 * @param {string|string[]|Object} target
 * @param {Object} [options]
 */
export async function composeRebuild(target, options = {}) {
  const resolved = wrapperOptions(target, options);
  const build = await runCompose(['build', '--no-cache'], resolved);
  if (build.cancelled || build.code !== 0) return build;
  return runCompose(['up', '-d', '--force-recreate'], resolved);
}
