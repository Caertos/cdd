/**
 * @jest-environment node
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFakeDockerEnv } from './support/fakeDocker.js';
import { TIMEOUTS } from '../src/helpers/constants.js';
import {
  checkComposeAvailability,
  resetComposeAvailabilityCache,
  findComposeFile,
  describeCommand,
  resolveComposeTarget,
  planComposeAction,
  runCompose,
  terminateActiveComposeProcessesSync,
  composeUp,
  composeDown,
  composeRestart,
  composeRebuild,
} from '../src/helpers/composeService.js';

const cleanups = [];

afterEach(() => {
  terminateActiveComposeProcessesSync();
  resetComposeAvailabilityCache();
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    try {
      cleanup();
    } catch {
      // Best-effort test cleanup.
    }
  }
});

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdd-compose-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeBin() {
  const bin = createFakeDockerEnv();
  cleanups.push(() => bin.cleanup());
  return bin;
}

function useFakeBin(bin, options) {
  const restore = bin.install(options);
  cleanups.push(restore);
  return restore;
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForPid(file, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const raw = fs.readFileSync(file, 'utf8').trim();
      if (raw) return Number(raw);
    } catch {
      // Not written yet.
    }
    await delay(20);
  }
  throw new Error(`Timed out waiting for PID file ${file}`);
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function waitForDead(pid, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!isAlive(pid)) return true;
    await delay(20);
  }
  return !isAlive(pid);
}

function killIfAlive(pid) {
  if (!pid || !isAlive(pid)) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Best effort.
  }
}

function logCallScript(logPath, extra = '') {
  return `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
${extra}
`;
}

function writeConfigDocker(bin, options = {}) {
  const {
    name = 'docker',
    logPath,
    stdout = '',
    stderr = '',
    code = 0,
    sleepMs = 0,
    json = null,
    jsonFailure = null,
    services = null,
  } = options;
  const jsonPayload =
    json === null
      ? stdout
      : typeof json === 'string'
        ? json
        : JSON.stringify(json);
  const servicesPayload = services === null ? stdout : services;
  const jsonBlock = jsonFailure
    ? `process.stderr.write(${JSON.stringify(jsonFailure.stderr ?? '')});
process.exitCode = ${jsonFailure.code ?? 1};`
    : `process.stdout.write(${JSON.stringify(jsonPayload)});
process.stderr.write(${JSON.stringify(stderr)});
process.exitCode = ${code};`;
  const servicesBlock = `process.stdout.write(${JSON.stringify(servicesPayload)});
process.stderr.write(${JSON.stringify(stderr)});
process.exitCode = ${code};`;
  const behavior =
    sleepMs > 0
      ? `setTimeout(() => {}, ${sleepMs});`
      : `if (args.includes('--format')) {
${jsonBlock}
} else {
${servicesBlock}
}`;
  bin.write(
    name,
    `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({
  args,
  cwd: process.cwd(),
  env: {
    COMPOSE_ANSI: process.env.COMPOSE_ANSI,
    COMPOSE_PROGRESS: process.env.COMPOSE_PROGRESS,
  },
}) + '\\n');
${behavior}
`
  );
}

describe('Compose timeouts', () => {
  test('constants expose the Compose timeouts without changing existing ones', () => {
    expect(TIMEOUTS.COMPOSE_CHECK).toBe(5000);
    expect(TIMEOUTS.COMPOSE_CONFIG_SERVICES).toBe(10000);
    expect(TIMEOUTS.COMPOSE_KILL_GRACE).toBe(3000);
    expect(TIMEOUTS.CONTAINER_OP).toBe(30000);
    expect(TIMEOUTS.PULL_IMAGE).toBe(300000);
  });
});

describe('checkComposeAvailability', () => {
  test('detects the plugin and parses the version', async () => {
    const bin = fakeBin();
    const logPath = path.join(tempDir(), 'calls.log');
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
if (args[0] === 'compose' && args[1] === 'version' && args[2] === '--short') {
  process.stdout.write('v2.29.1\\n');
  process.exitCode = 0;
} else {
  process.exitCode = 1;
}
`
    );
    useFakeBin(bin);

    await expect(checkComposeAvailability()).resolves.toEqual({
      available: true,
      version: '2.29.1',
      kind: 'plugin',
    });
    expect(readJsonLines(logPath)).toEqual([['compose', 'version', '--short']]);
  });

  test('falls back to standalone docker-compose', async () => {
    const bin = fakeBin();
    const logPath = path.join(tempDir(), 'calls.log');
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ bin: 'docker', args }) + '\\n');
process.exitCode = 1;
`
    );
    bin.write(
      'docker-compose',
      `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ bin: 'docker-compose', args }) + '\\n');
if (args[0] === 'version' && args[1] === '--short') {
  process.stdout.write('2.20.0\\n');
  process.exitCode = 0;
} else {
  process.exitCode = 1;
}
`
    );
    useFakeBin(bin);

    await expect(checkComposeAvailability()).resolves.toEqual({
      available: true,
      version: '2.20.0',
      kind: 'standalone',
    });
    expect(readJsonLines(logPath)).toEqual([
      { bin: 'docker', args: ['compose', 'version', '--short'] },
      { bin: 'docker-compose', args: ['version', '--short'] },
    ]);
  });

  test('reports Compose as unavailable when neither binary works', async () => {
    const bin = fakeBin();
    useFakeBin(bin, { replace: true });

    await expect(checkComposeAvailability()).resolves.toEqual({
      available: false,
      version: null,
      kind: null,
    });
  });

  test('caches the result, including unavailable, until the cache is reset', async () => {
    const bin = fakeBin();
    const logPath = path.join(tempDir(), 'calls.log');
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
if (args[0] === 'compose' && args[1] === 'version' && args[2] === '--short') {
  process.stdout.write('v2.29.1\\n');
  process.exitCode = 0;
} else {
  process.exitCode = 1;
}
`
    );
    useFakeBin(bin);

    const first = await checkComposeAvailability();
    const second = await checkComposeAvailability();
    expect(second).toEqual(first);
    expect(readJsonLines(logPath)).toHaveLength(1);

    resetComposeAvailabilityCache();
    await checkComposeAvailability();
    expect(readJsonLines(logPath)).toHaveLength(2);
  });

  test('caches an unavailable result too', async () => {
    const bin = fakeBin();
    const logPath = path.join(tempDir(), 'calls.log');
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
process.exitCode = 1;
`
    );
    useFakeBin(bin);

    await expect(checkComposeAvailability()).resolves.toEqual({
      available: false,
      version: null,
      kind: null,
    });
    await expect(checkComposeAvailability()).resolves.toEqual({
      available: false,
      version: null,
      kind: null,
    });
    expect(readJsonLines(logPath)).toHaveLength(1);
  });
});

describe('findComposeFile', () => {
  test('picks compose.yaml, reads services and passes the exact config invocation', async () => {
    const root = tempDir();
    const dir = path.join(root, 'My Project!');
    fs.mkdirSync(dir);
    for (const filename of [
      'compose.yaml',
      'compose.yml',
      'docker-compose.yaml',
      'docker-compose.yml',
    ]) {
      fs.writeFileSync(path.join(dir, filename), 'services: {}\n');
    }
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      logPath,
      json: { services: { db: {}, web: {} } },
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result).toEqual({
      path: path.join(dir, 'compose.yaml'),
      dir: path.resolve(dir),
      filename: 'compose.yaml',
      configFiles: [path.join(dir, 'compose.yaml')],
      projectName: 'myproject',
      services: ['db', 'web'],
      error: null,
    });
    const calls = readJsonLines(logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([
      'compose',
      '-f',
      path.join(dir, 'compose.yaml'),
      'config',
      '--format',
      'json',
    ]);
    expect(calls[0].cwd).toBe(fs.realpathSync(dir));
    expect(calls[0].env).toEqual({
      COMPOSE_ANSI: 'never',
      COMPOSE_PROGRESS: 'plain',
    });
  });

  test('detects the first existing override and passes both files to one config probe', async () => {
    const root = tempDir();
    const dir = path.join(root, 'with-override');
    fs.mkdirSync(dir);
    const main = path.join(dir, 'compose.yaml');
    const override = path.join(dir, 'compose.override.yaml');
    fs.writeFileSync(main, 'services:\n  web:\n    image: nginx\n');
    fs.writeFileSync(override, 'services:\n  extra:\n    image: redis\n');
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      logPath,
      json: { services: { web: {}, extra: {} } },
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result).toEqual({
      path: main,
      dir: path.resolve(dir),
      filename: 'compose.yaml',
      configFiles: [main, override],
      projectName: 'with-override',
      services: ['web', 'extra'],
      error: null,
    });
    const calls = readJsonLines(logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([
      'compose',
      '-f',
      main,
      '-f',
      override,
      'config',
      '--format',
      'json',
    ]);
    expect(calls[0].cwd).toBe(fs.realpathSync(dir));
  });

  test('follows the override filename precedence in order', async () => {
    const root = tempDir();
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, { logPath, json: { services: { web: {} } } });
    useFakeBin(bin);

    const cases = [
      {
        files: ['compose.override.yml', 'compose.override.yaml'],
        expected: 'compose.override.yml',
      },
      {
        files: ['compose.override.yaml', 'docker-compose.override.yml'],
        expected: 'compose.override.yaml',
      },
      {
        files: ['docker-compose.override.yml', 'docker-compose.override.yaml'],
        expected: 'docker-compose.override.yml',
      },
      {
        files: ['docker-compose.override.yaml'],
        expected: 'docker-compose.override.yaml',
      },
    ];

    for (const [index, entry] of cases.entries()) {
      const dir = path.join(root, `override-${index}`);
      fs.mkdirSync(dir);
      const main = path.join(dir, 'compose.yaml');
      fs.writeFileSync(main, 'services: {}\n');
      for (const filename of entry.files) {
        fs.writeFileSync(path.join(dir, filename), 'services: {}\n');
      }
      const result = await findComposeFile(dir, { kind: 'plugin' });
      expect(result.path).toBe(main);
      expect(result.filename).toBe('compose.yaml');
      expect(result.configFiles).toEqual([
        main,
        path.join(dir, entry.expected),
      ]);
    }
  });

  test('follows the Compose filename precedence in order', async () => {
    const root = tempDir();
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, { logPath, json: { services: { web: {} } } });
    useFakeBin(bin);

    const cases = [
      { files: ['compose.yml', 'docker-compose.yaml'], expected: 'compose.yml' },
      {
        files: ['docker-compose.yaml', 'docker-compose.yml'],
        expected: 'docker-compose.yaml',
      },
      { files: ['docker-compose.yml'], expected: 'docker-compose.yml' },
    ];

    for (const [index, entry] of cases.entries()) {
      const dir = path.join(root, `case-${index}`);
      fs.mkdirSync(dir);
      for (const filename of entry.files) {
        fs.writeFileSync(path.join(dir, filename), 'services: {}\n');
      }
      const result = await findComposeFile(dir, { kind: 'plugin' });
      expect(result.filename).toBe(entry.expected);
      expect(result.path).toBe(path.join(dir, entry.expected));
    }
  });

  test('uses a top-level YAML name when present, ignoring nested names', async () => {
    const root = tempDir();
    const dir = path.join(root, 'folder-name');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'compose.yaml'),
      [
        'services:',
        '  web:',
        '    name: nested-ignored',
        'name: "custom-app" # comment',
        '',
      ].join('\n')
    );
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, { logPath, json: { services: { web: {} } } });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });
    expect(result.projectName).toBe('custom-app');
  });

  test('prefers the project name reported by Compose config JSON over the YAML name', async () => {
    const root = tempDir();
    const dir = path.join(root, 'folder-name');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'compose.yaml'),
      'name: yaml-name\nservices:\n  web:\n    image: nginx\n'
    );
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      logPath,
      json: { name: 'from-compose', services: { web: {} } },
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });
    expect(result.projectName).toBe('from-compose');
    expect(result.services).toEqual(['web']);
  });

  test('reads the real project name from Compose config JSON, including .env COMPOSE_PROJECT_NAME', async () => {
    const root = tempDir();
    const dir = path.join(root, 'from-env');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'compose.yaml'),
      'services:\n  api:\n    image: nginx\n'
    );
    fs.writeFileSync(
      path.join(dir, '.env'),
      'COMPOSE_PROJECT_NAME=cddt-desde-env\n'
    );
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
  process.exit(0);
}
let envName = null;
try {
  const envText = fs.readFileSync(path.join(process.cwd(), '.env'), 'utf8');
  for (const line of envText.split(/\\r?\\n/)) {
    const match = /^COMPOSE_PROJECT_NAME=(.*)$/.exec(line.trim());
    if (match) envName = match[1];
  }
} catch {}
if (args.includes('config') && args.includes('--format') && args.includes('json')) {
  process.stdout.write(JSON.stringify({
    ...(envName ? { name: envName } : {}),
    services: { api: {}, db: {} },
  }));
  process.exit(0);
}
process.exit(1);
`
    );
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result).toEqual({
      path: path.join(dir, 'compose.yaml'),
      dir: path.resolve(dir),
      filename: 'compose.yaml',
      configFiles: [path.join(dir, 'compose.yaml')],
      projectName: 'cddt-desde-env',
      services: ['api', 'db'],
      error: null,
    });
    const configCalls = readJsonLines(logPath).filter((call) =>
      call.args.includes('config')
    );
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].args).toEqual([
      'compose',
      '-f',
      path.join(dir, 'compose.yaml'),
      'config',
      '--format',
      'json',
    ]);
    expect(configCalls[0].cwd).toBe(fs.realpathSync(dir));
  });

  test('falls back to YAML name and config --services when config --format json fails', async () => {
    const root = tempDir();
    const dir = path.join(root, 'fallback-project');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'compose.yaml'),
      'name: yaml-name\nservices: {}\n'
    );
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      logPath,
      jsonFailure: { code: 1, stderr: 'unknown flag: --format\n' },
      services: 'db\nweb\n',
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result.projectName).toBe('yaml-name');
    expect(result.services).toEqual(['db', 'web']);
    expect(result.error).toBeNull();
    const configCalls = readJsonLines(logPath).filter((call) =>
      call.args.includes('config')
    );
    expect(configCalls).toHaveLength(2);
    expect(configCalls[0].args.slice(-3)).toEqual([
      'config',
      '--format',
      'json',
    ]);
    expect(configCalls[1].args.slice(-2)).toEqual(['config', '--services']);
  });

  test('falls back to config --services when config --format json returns invalid JSON', async () => {
    const root = tempDir();
    const dir = path.join(root, 'invalid-json-project');
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, 'compose.yaml'),
      'name: yaml-name\nservices: {}\n'
    );
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      logPath,
      json: 'not json',
      services: 'api\n',
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result.projectName).toBe('yaml-name');
    expect(result.services).toEqual(['api']);
    expect(result.error).toBeNull();
    const configCalls = readJsonLines(logPath).filter((call) =>
      call.args.includes('config')
    );
    expect(configCalls).toHaveLength(2);
    expect(configCalls[1].args.slice(-2)).toEqual(['config', '--services']);
  });

  test('passes both -f files in order to the fallback config --services probe', async () => {
    const root = tempDir();
    const dir = path.join(root, 'fallback-override');
    fs.mkdirSync(dir);
    const main = path.join(dir, 'compose.yaml');
    const override = path.join(dir, 'compose.override.yaml');
    fs.writeFileSync(main, 'services: {}\n');
    fs.writeFileSync(override, 'services: {}\n');
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      logPath,
      jsonFailure: { code: 1, stderr: 'unknown flag: --format\n' },
      services: 'web\nextra\n',
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result.configFiles).toEqual([main, override]);
    expect(result.services).toEqual(['web', 'extra']);
    const configCalls = readJsonLines(logPath).filter((call) =>
      call.args.includes('config')
    );
    expect(configCalls).toHaveLength(2);
    expect(configCalls[0].args).toEqual([
      'compose',
      '-f',
      main,
      '-f',
      override,
      'config',
      '--format',
      'json',
    ]);
    expect(configCalls[1].args).toEqual([
      'compose',
      '-f',
      main,
      '-f',
      override,
      'config',
      '--services',
    ]);
  });

  test('returns null when no Compose file exists or the directory is missing', async () => {
    const root = tempDir();
    const empty = path.join(root, 'empty');
    fs.mkdirSync(empty);

    expect(await findComposeFile(empty)).toBeNull();
    expect(await findComposeFile(path.join(root, 'missing'))).toBeNull();
  });

  test('does not recurse into subdirectories', async () => {
    const root = tempDir();
    const nested = path.join(root, 'nested');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, 'compose.yaml'), 'services: {}\n');

    expect(await findComposeFile(root)).toBeNull();
  });

  test.each([
    [
      'broken YAML',
      '\u001b[31myaml: line 3: mapping values are not allowed here\u001b[0m\n',
      'mapping values are not allowed here',
    ],
    [
      'missing variable',
      'required variable DB_PASSWORD is missing a value\n',
      'required variable DB_PASSWORD is missing a value',
    ],
  ])(
    'returns the project with a sanitized error on %s',
    async (_label, stderr, marker) => {
      const root = tempDir();
      const dir = path.join(root, 'broken-project');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'compose.yaml'), 'name: broken\n');
      const logPath = path.join(root, 'calls.log');
      const bin = fakeBin();
      writeConfigDocker(bin, { logPath, stderr, code: 1 });
      useFakeBin(bin);

      const result = await findComposeFile(dir, { kind: 'plugin' });

      expect(result).not.toBeNull();
      expect(result.path).toBe(path.join(dir, 'compose.yaml'));
      expect(result.projectName).toBe('broken');
      expect(result.services).toEqual([]);
      expect(result.error).toContain(marker);
      expect(result.error).not.toContain('\u001b');
      expect(result.error).not.toContain('\n');
    }
  );

  test('times out the primary config probe and still returns the project without waiting again', async () => {
    const root = tempDir();
    const dir = path.join(root, 'slow-project');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'compose.yaml'), 'services: {}\n');
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, { logPath, sleepMs: 5000 });
    useFakeBin(bin);

    const started = Date.now();
    const result = await findComposeFile(dir, { kind: 'plugin', timeoutMs: 1500 });

    expect(Date.now() - started).toBeLessThan(3000);
    expect(result).not.toBeNull();
    expect(result.services).toEqual([]);
    expect(result.error).toMatch(/timed out/i);
    const configCalls = readJsonLines(logPath).filter((call) =>
      call.args.includes('config')
    );
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].args.slice(-3)).toEqual([
      'config',
      '--format',
      'json',
    ]);
  });

  test('supports the standalone binary when kind is standalone', async () => {
    const root = tempDir();
    const dir = path.join(root, 'standalone-project');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'docker-compose.yml'), 'services: {}\n');
    const logPath = path.join(root, 'calls.log');
    const bin = fakeBin();
    writeConfigDocker(bin, {
      name: 'docker-compose',
      logPath,
      json: { services: { api: {}, worker: {} } },
    });
    useFakeBin(bin);

    const result = await findComposeFile(dir, { kind: 'standalone' });

    expect(result.filename).toBe('docker-compose.yml');
    expect(result.services).toEqual(['api', 'worker']);
    const calls = readJsonLines(logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([
      '-f',
      path.join(dir, 'docker-compose.yml'),
      'config',
      '--format',
      'json',
    ]);
  });

  test('returns the project with a sanitized error when the binary cannot spawn', async () => {
    const root = tempDir();
    const dir = path.join(root, 'no-compose');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'compose.yaml'), 'services: {}\n');
    const bin = fakeBin();
    useFakeBin(bin, { replace: true });

    const result = await findComposeFile(dir, { kind: 'plugin' });

    expect(result).not.toBeNull();
    expect(result.services).toEqual([]);
    expect(result.error).toMatch(/docker|ENOENT/i);
    expect(result.error).not.toContain('\u001b');
  });
});

describe('describeCommand', () => {
  test('renders the exact plugin command with project, files and env files in order', () => {
    expect(
      describeCommand(['up', '-d'], '/srv/shop/compose.yaml', {
        projectName: 'shop',
        envFiles: ['/srv/shop/.env'],
      })
    ).toBe(
      'docker compose -p shop -f /srv/shop/compose.yaml --env-file /srv/shop/.env up -d'
    );

    expect(
      describeCommand(['up', '-d'], ['/a/compose.yaml', '/b/override.yaml'], {
        projectName: 'shop',
        envFiles: ['/a/.env', '/b/.env'],
      })
    ).toBe(
      'docker compose -p shop -f /a/compose.yaml -f /b/override.yaml --env-file /a/.env --env-file /b/.env up -d'
    );
  });

  test('renders standalone and file-less commands', () => {
    expect(
      describeCommand(['down'], '/srv/shop/compose.yaml', {
        kind: 'standalone',
        projectName: 'shop',
      })
    ).toBe('docker-compose -p shop -f /srv/shop/compose.yaml down');

    expect(describeCommand(['restart'], null)).toBe('docker compose restart');
  });

  test('quotes paths with whitespace and shell-special characters', () => {
    const file = '/tmp/a b/$HOME/"x"`y`\\z.yaml';
    expect(describeCommand(['up', '-d'], file)).toBe(
      'docker compose -f "/tmp/a b/\\$HOME/\\"x\\"\\`y\\`\\\\z.yaml" up -d'
    );
  });

  test('sanitizes control sequences from every displayed token', () => {
    const display = describeCommand(
      ['up\u001b[31m', '-d'],
      '/tmp/proj/compose.yaml\ninjected',
      { projectName: 'shop\u0007bell' }
    );

    expect(display).not.toContain('\u001b');
    expect(display).not.toContain('\u0007');
    expect(display).not.toContain('\n');
    expect(display).toContain('shop');
    expect(display).toContain('up');
    expect(display).toContain('-d');
  });
});

function makeProjectFixture() {
  const root = tempDir();
  const workDir = path.join(root, 'project');
  fs.mkdirSync(workDir);
  const file1 = path.join(workDir, 'compose.yaml');
  const file2 = path.join(workDir, 'compose.override.yaml');
  const env1 = path.join(workDir, '.env');
  fs.writeFileSync(file1, 'services: {}\n');
  fs.writeFileSync(file2, 'services: {}\n');
  fs.writeFileSync(env1, 'A=1\n');
  return { root, workDir, file1, file2, env1 };
}

function makeLabelProject(fixture, overrides = {}) {
  return {
    name: 'shop',
    workingDir: fixture.workDir,
    configFiles: [fixture.file1, fixture.file2],
    envFiles: [fixture.env1],
    ...overrides,
  };
}

function makeDiskProject(fixture, overrides = {}) {
  return {
    source: 'disk',
    name: 'blog',
    file: {
      path: fixture.file1,
      dir: fixture.workDir,
      filename: 'compose.yaml',
      projectName: 'blog',
      services: ['web'],
      error: 'broken yaml',
    },
    ...overrides,
  };
}

function makeRememberedDiskProject(fixture, overrides = {}) {
  return {
    source: 'disk',
    identity: 'label',
    name: 'shop',
    workingDir: fixture.workDir,
    configFiles: [fixture.file1, fixture.file2],
    environmentFiles: [fixture.env1],
    file: {
      path: fixture.file1,
      dir: fixture.workDir,
      filename: 'compose.yaml',
      projectName: 'shop',
      services: ['web'],
      error: null,
    },
    services: ['web'],
    error: null,
    containers: [],
    realPath: fixture.file1,
    ...overrides,
  };
}

describe('resolveComposeTarget', () => {
  test('accepts a valid label project with envFiles or environmentFiles', () => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture);

    expect(resolveComposeTarget(project)).toEqual({
      ok: true,
      reason: '',
      source: 'label',
      identity: 'label',
      projectName: 'shop',
      workingDir: fixture.workDir,
      configFiles: [fixture.file1, fixture.file2],
      envFiles: [fixture.env1],
    });

    const withLegacyKey = makeLabelProject(fixture, {
      envFiles: undefined,
      environmentFiles: [fixture.env1],
    });
    expect(resolveComposeTarget(withLegacyKey).envFiles).toEqual([
      fixture.env1,
    ]);
  });

  test('accepts a label project with missing or empty env files', () => {
    const fixture = makeProjectFixture();
    const noEnv = makeLabelProject(fixture, { envFiles: undefined });
    const emptyEnv = makeLabelProject(fixture, { envFiles: [] });

    expect(resolveComposeTarget(noEnv)).toMatchObject({
      ok: true,
      envFiles: [],
    });
    expect(resolveComposeTarget(emptyEnv)).toMatchObject({
      ok: true,
      envFiles: [],
    });
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['string', 'project'],
    ['number', 42],
  ])('rejects %s as no-project', (_label, project) => {
    expect(resolveComposeTarget(project)).toMatchObject({
      ok: false,
      reason: 'no-project',
    });
  });

  test.each([
    '',
    '   ',
    'bad name',
    'bad/name',
    'bad.name',
    '-leading',
    '_leading',
    'shop\n',
    'shop\u001b[31m',
    '\u001b[31mshop',
  ])('rejects hostile project name %p', (name) => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture, { name });
    expect(resolveComposeTarget(project)).toMatchObject({
      ok: false,
      reason: 'invalid-name',
    });
  });

  test.each([
    ['relative', 'relative/dir'],
    ['missing', '/definitely/not/here'],
  ])('rejects %s working dir', (_label, workingDir) => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture, { workingDir });
    expect(resolveComposeTarget(project)).toMatchObject({
      ok: false,
      reason: 'invalid-working-dir',
    });
  });

  test('rejects a working dir that is a file or carries control chars', () => {
    const fixture = makeProjectFixture();
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { workingDir: fixture.file1 })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-working-dir' });
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { workingDir: `${fixture.workDir}\n` })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-working-dir' });
  });

  test.each([
    ['empty', []],
    ['missing', undefined],
    ['relative', ['relative/compose.yaml']],
    ['missing file', ['/definitely/not/here/compose.yaml']],
  ])('rejects %s config files', (_label, configFiles) => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture, { configFiles });
    expect(resolveComposeTarget(project)).toMatchObject({
      ok: false,
      reason: 'invalid-config-file',
    });
  });

  test('rejects a config file that is a directory or carries control chars', () => {
    const fixture = makeProjectFixture();
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { configFiles: [fixture.workDir] })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-config-file' });
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { configFiles: [`${fixture.file1}\n`] })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-config-file' });
  });

  test('rejects invalid env files', () => {
    const fixture = makeProjectFixture();
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { envFiles: fixture.env1 })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-env-file' });
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { envFiles: ['relative/.env'] })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-env-file' });
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, { envFiles: ['/definitely/not/here/.env'] })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-env-file' });
    expect(
      resolveComposeTarget(
        makeLabelProject(fixture, {
          envFiles: [`${fixture.env1}\u0007`],
        })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-env-file' });
  });

  test('accepts a disk project even when its config has services/error', () => {
    const fixture = makeProjectFixture();
    const project = makeDiskProject(fixture);

    expect(resolveComposeTarget(project)).toEqual({
      ok: true,
      reason: '',
      source: 'disk',
      identity: 'file',
      projectName: 'blog',
      workingDir: fixture.workDir,
      configFiles: [fixture.file1],
      envFiles: [],
    });
  });

  test('accepts a disk project with multiple config files and validates all of them', () => {
    const fixture = makeProjectFixture();
    const project = makeDiskProject(fixture, {
      file: {
        path: fixture.file1,
        dir: fixture.workDir,
        filename: 'compose.yaml',
        projectName: 'blog',
        configFiles: [fixture.file1, fixture.file2],
        services: ['web', 'extra'],
        error: null,
      },
    });

    expect(resolveComposeTarget(project)).toEqual({
      ok: true,
      reason: '',
      source: 'disk',
      identity: 'file',
      projectName: 'blog',
      workingDir: fixture.workDir,
      configFiles: [fixture.file1, fixture.file2],
      envFiles: [],
    });

    expect(
      resolveComposeTarget(
        makeDiskProject(fixture, {
          file: {
            path: fixture.file1,
            dir: fixture.workDir,
            configFiles: [fixture.file1, '/definitely/not/here/override.yml'],
          },
        })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-config-file' });
  });

  test('accepts a disk project whose file is a path string', () => {
    const fixture = makeProjectFixture();
    const project = {
      source: 'disk',
      name: 'blog',
      file: fixture.file1,
    };

    expect(resolveComposeTarget(project)).toMatchObject({
      ok: true,
      source: 'disk',
      identity: 'file',
      projectName: 'blog',
      workingDir: fixture.workDir,
      configFiles: [fixture.file1],
    });
  });

  test('accepts a remembered disk project with the full label identity', () => {
    const fixture = makeProjectFixture();
    const project = makeRememberedDiskProject(fixture);

    expect(resolveComposeTarget(project)).toEqual({
      ok: true,
      reason: '',
      source: 'disk',
      identity: 'label',
      projectName: 'shop',
      workingDir: fixture.workDir,
      configFiles: [fixture.file1, fixture.file2],
      envFiles: [fixture.env1],
    });
  });

  test.each([
    ['control name', { name: '\u001b[31mshop' }, 'invalid-name'],
    ['bad name', { name: 'bad name' }, 'invalid-name'],
    ['missing name', { name: '' }, 'invalid-name'],
    ['relative working dir', { workingDir: 'relative/dir' }, 'invalid-working-dir'],
    [
      'control working dir',
      { workingDir: '/tmp/shop\n' },
      'invalid-working-dir',
    ],
    ['empty config files', { configFiles: [] }, 'invalid-config-file'],
    [
      'missing config file',
      { configFiles: ['/definitely/not/here/compose.yaml'] },
      'invalid-config-file',
    ],
    [
      'control config file',
      { configFiles: [`/tmp/compose.yaml\u001b[31m`] },
      'invalid-config-file',
    ],
    [
      'missing env file',
      { environmentFiles: ['/definitely/not/here/.env'] },
      'invalid-env-file',
    ],
    [
      'control env file',
      { environmentFiles: [`/tmp/.env\u0007`] },
      'invalid-env-file',
    ],
  ])(
    'rejects a remembered disk project with %s without falling back to default disk',
    (_label, overrides, reason) => {
      const fixture = makeProjectFixture();
      const project = makeRememberedDiskProject(fixture, overrides);
      expect(resolveComposeTarget(project)).toMatchObject({
        ok: false,
        reason,
      });
      expect(planComposeAction(project, 'up')).toEqual({ ok: false, reason });
    }
  );

  test('rejects disk projects with relative or missing files or dirs', () => {
    const fixture = makeProjectFixture();
    expect(
      resolveComposeTarget(
        makeDiskProject(fixture, {
          file: { path: 'compose.yaml', dir: fixture.workDir },
        })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-config-file' });

    expect(
      resolveComposeTarget(
        makeDiskProject(fixture, {
          file: { path: fixture.file1, dir: '/definitely/not/here' },
        })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-working-dir' });

    expect(
      resolveComposeTarget(
        makeDiskProject(fixture, {
          file: { path: `${fixture.file1}\n`, dir: fixture.workDir },
        })
      )
    ).toMatchObject({ ok: false, reason: 'invalid-config-file' });
  });
});

describe('planComposeAction', () => {
  test('plans up with the exact label identity and order', () => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture);

    const plan = planComposeAction(project, 'up');

    expect(plan.ok).toBe(true);
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]).toEqual({
      action: 'up',
      args: ['up', '-d'],
      command: 'docker',
      spawnArgs: [
        'compose',
        '-p',
        'shop',
        '-f',
        fixture.file1,
        '-f',
        fixture.file2,
        '--env-file',
        fixture.env1,
        'up',
        '-d',
      ],
      display: `docker compose -p shop -f ${fixture.file1} -f ${fixture.file2} --env-file ${fixture.env1} up -d`,
      cwd: fixture.workDir,
      target: resolveComposeTarget(project),
    });
    expect(plan.commands).toEqual([plan.steps[0].display]);
  });

  test('plans down and restart with their fixed args', () => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture);

    const down = planComposeAction(project, 'down');
    expect(down.ok).toBe(true);
    expect(down.steps[0].action).toBe('down');
    expect(down.steps[0].spawnArgs.slice(-1)).toEqual(['down']);
    expect(down.steps[0].spawnArgs).not.toContain('-v');

    const restart = planComposeAction(project, 'restart');
    expect(restart.ok).toBe(true);
    expect(restart.steps[0].action).toBe('restart');
    expect(restart.steps[0].spawnArgs.slice(-1)).toEqual(['restart']);
  });

  test('plans rebuild as build --no-cache then up -d --force-recreate', () => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture);

    const plan = planComposeAction(project, 'rebuild');

    expect(plan.ok).toBe(true);
    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0].action).toBe('build');
    expect(plan.steps[0].spawnArgs.slice(-2)).toEqual(['build', '--no-cache']);
    expect(plan.steps[1].action).toBe('up');
    expect(plan.steps[1].spawnArgs.slice(-3)).toEqual([
      'up',
      '-d',
      '--force-recreate',
    ]);
    expect(plan.commands).toHaveLength(2);
    expect(plan.commands[0]).toMatch(/build --no-cache$/);
    expect(plan.commands[1]).toMatch(/up -d --force-recreate$/);
  });

  test('plans disk projects without -p and with the file cwd', () => {
    const fixture = makeProjectFixture();
    const project = makeDiskProject(fixture);

    const plan = planComposeAction(project, 'up');

    expect(plan.ok).toBe(true);
    expect(plan.steps[0].spawnArgs).toEqual([
      'compose',
      '-f',
      fixture.file1,
      'up',
      '-d',
    ]);
    expect(plan.steps[0].spawnArgs).not.toContain('-p');
    expect(plan.steps[0].cwd).toBe(fixture.workDir);
  });

  test('plans every action for a default disk project with all config files in order', () => {
    const fixture = makeProjectFixture();
    const project = makeDiskProject(fixture, {
      file: {
        path: fixture.file1,
        dir: fixture.workDir,
        filename: 'compose.yaml',
        projectName: 'blog',
        configFiles: [fixture.file1, fixture.file2],
        services: ['web', 'extra'],
        error: null,
      },
    });

    for (const action of ['up', 'down', 'restart', 'rebuild']) {
      const plan = planComposeAction(project, action);
      expect(plan.ok).toBe(true);
      for (const step of plan.steps) {
        expect(step.spawnArgs.slice(0, 5)).toEqual([
          'compose',
          '-f',
          fixture.file1,
          '-f',
          fixture.file2,
        ]);
        expect(step.display).toContain(
          `docker compose -f ${fixture.file1} -f ${fixture.file2}`
        );
        expect(step.cwd).toBe(fixture.workDir);
      }
    }

    const up = planComposeAction(project, 'up');
    expect(up.steps[0].spawnArgs).toEqual([
      'compose',
      '-f',
      fixture.file1,
      '-f',
      fixture.file2,
      'up',
      '-d',
    ]);
    expect(up.commands).toEqual([
      `docker compose -f ${fixture.file1} -f ${fixture.file2} up -d`,
    ]);

    const rebuild = planComposeAction(project, 'rebuild');
    expect(rebuild.steps).toHaveLength(2);
    expect(rebuild.steps[0].spawnArgs.slice(-2)).toEqual([
      'build',
      '--no-cache',
    ]);
    expect(rebuild.steps[1].spawnArgs.slice(-3)).toEqual([
      'up',
      '-d',
      '--force-recreate',
    ]);
  });

  test('plans a default disk project without -p or env files even when extra fields exist', () => {
    const fixture = makeProjectFixture();
    const project = makeDiskProject(fixture, {
      identity: 'file',
      workingDir: fixture.workDir,
      environmentFiles: [fixture.env1],
      envFiles: [fixture.env1],
    });

    const plan = planComposeAction(project, 'up');

    expect(plan.ok).toBe(true);
    expect(plan.steps[0].spawnArgs).toEqual([
      'compose',
      '-f',
      fixture.file1,
      'up',
      '-d',
    ]);
    expect(plan.steps[0].spawnArgs).not.toContain('-p');
    expect(plan.steps[0].spawnArgs).not.toContain('--env-file');
    expect(plan.steps[0].cwd).toBe(fixture.workDir);
  });

  test('plans a remembered disk project with the exact label identity', () => {
    const fixture = makeProjectFixture();
    const project = makeRememberedDiskProject(fixture);

    const plan = planComposeAction(project, 'up');

    expect(plan.ok).toBe(true);
    expect(plan.steps[0]).toEqual({
      action: 'up',
      args: ['up', '-d'],
      command: 'docker',
      spawnArgs: [
        'compose',
        '-p',
        'shop',
        '-f',
        fixture.file1,
        '-f',
        fixture.file2,
        '--env-file',
        fixture.env1,
        'up',
        '-d',
      ],
      display: `docker compose -p shop -f ${fixture.file1} -f ${fixture.file2} --env-file ${fixture.env1} up -d`,
      cwd: fixture.workDir,
      target: resolveComposeTarget(project),
    });
    expect(plan.commands).toEqual([plan.steps[0].display]);
  });

  test('plans down, restart and rebuild for a remembered disk project with the label identity', () => {
    const fixture = makeProjectFixture();
    const project = makeRememberedDiskProject(fixture);

    for (const action of ['down', 'restart', 'rebuild']) {
      const plan = planComposeAction(project, action);
      expect(plan.ok).toBe(true);
      for (const step of plan.steps) {
        expect(step.spawnArgs.slice(0, 8)).toEqual([
          'compose',
          '-p',
          'shop',
          '-f',
          fixture.file1,
          '-f',
          fixture.file2,
          '--env-file',
        ]);
        expect(step.spawnArgs[8]).toBe(fixture.env1);
        expect(step.cwd).toBe(fixture.workDir);
      }
    }
  });

  test('rejects an invalid remembered disk identity without falling back to default disk', () => {
    const fixture = makeProjectFixture();
    const project = makeRememberedDiskProject(fixture, {
      name: '\u001b[31mshop',
    });

    expect(planComposeAction(project, 'up')).toEqual({
      ok: false,
      reason: 'invalid-name',
    });
  });

  test('uses the standalone executable when requested', () => {
    const fixture = makeProjectFixture();
    const project = makeLabelProject(fixture);

    const plan = planComposeAction(project, 'up', { kind: 'standalone' });

    expect(plan.ok).toBe(true);
    expect(plan.steps[0].command).toBe('docker-compose');
    expect(plan.steps[0].spawnArgs.slice(0, 2)).toEqual(['-p', 'shop']);
    expect(plan.steps[0].display).toMatch(/^docker-compose -p shop /);
  });

  test('returns ok:false for invalid targets or unknown actions', () => {
    const fixture = makeProjectFixture();
    expect(
      planComposeAction(
        makeLabelProject(fixture, { workingDir: 'relative' }),
        'up'
      )
    ).toEqual({ ok: false, reason: 'invalid-working-dir' });

    expect(
      planComposeAction(makeLabelProject(fixture), 'explode')
    ).toEqual({ ok: false, reason: 'invalid-action' });
  });

  test('never includes destructive flags in any action for label or disk projects', () => {
    const fixture = makeProjectFixture();
    const projects = [
      makeLabelProject(fixture),
      makeDiskProject(fixture),
      makeRememberedDiskProject(fixture),
    ];
    const forbiddenTokens = ['-v', '--volumes', '--remove-orphans', '--rmi'];
    const forbiddenText = [
      ' -v ',
      ' --volumes',
      ' --remove-orphans',
      ' --rmi',
      'builder prune',
    ];

    for (const project of projects) {
      for (const action of ['up', 'down', 'restart', 'rebuild']) {
        const plan = planComposeAction(project, action);
        expect(plan.ok).toBe(true);
        for (const step of plan.steps) {
          for (const token of forbiddenTokens) {
            expect(step.spawnArgs).not.toContain(token);
          }
          for (const text of forbiddenText) {
            expect(` ${step.display}`).not.toContain(text);
          }
        }
        for (const command of plan.commands) {
          for (const text of forbiddenText) {
            expect(` ${command}`).not.toContain(text);
          }
        }
      }
    }

    expect(
      planComposeAction(makeLabelProject(fixture), 'down').steps[0].spawnArgs
    ).not.toContain('-v');
  });
});

describe('runCompose', () => {
  test('separates stdout and stderr, sanitizes lines and skips empty lines', async () => {
    const cwd = tempDir();
    const bin = fakeBin();
    bin.write(
      'docker',
      `
process.stdout.write('out1\\nout2\\n\\n\\u001b[31mred\\u001b[0m\\nout3');
process.stderr.write('err1\\nerr2\\n');
`
    );
    useFakeBin(bin);

    const lines = [];
    const result = await runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      onLine: (line, stream) => lines.push({ line, stream }),
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    expect(
      lines.filter((entry) => entry.stream === 'stdout').map((e) => e.line)
    ).toEqual(['out1', 'out2', 'red', 'out3']);
    expect(
      lines.filter((entry) => entry.stream === 'stderr').map((e) => e.line)
    ).toEqual(['err1', 'err2']);
    expect(lines.some((entry) => entry.line === '')).toBe(false);
  });

  test('handles chunks split mid-line and mid UTF-8 character', async () => {
    const cwd = tempDir();
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const full = Buffer.from('primera línea\\ncafé 🐳 fin\\núltima\\n', 'utf8');
const cuts = [3, full.indexOf(0xc3) + 1, full.indexOf(0xf0) + 2]
  .filter((cut) => cut > 0 && cut < full.length)
  .sort((a, b) => a - b);
let previous = 0;
let index = 0;
function writeNext() {
  if (index >= cuts.length) {
    if (previous < full.length) process.stdout.write(full.subarray(previous));
    return;
  }
  const cut = cuts[index++];
  if (cut > previous) {
    process.stdout.write(full.subarray(previous, cut));
    previous = cut;
  }
  setTimeout(writeNext, 15);
}
writeNext();
`
    );
    useFakeBin(bin);

    const lines = [];
    const result = await runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      onLine: (line) => lines.push(line),
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    expect(lines).toEqual(['primera línea', 'café 🐳 fin', 'última']);
  });

  test('treats CR, LF and CRLF as line breaks even across chunks', async () => {
    const cwd = tempDir();
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const chunks = ['a\\r', '\\nb\\rc\\r\\nd'];
let index = 0;
function writeNext() {
  if (index >= chunks.length) return;
  process.stdout.write(chunks[index++]);
  setTimeout(writeNext, 15);
}
writeNext();
`
    );
    useFakeBin(bin);

    const lines = [];
    const result = await runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      onLine: (line) => lines.push(line),
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    expect(lines).toEqual(['a', 'b', 'c', 'd']);
  });

  test('spawns with the target identity, Compose env, cwd and ignored stdin', async () => {
    const fixture = makeProjectFixture();
    const fileWithSpace = path.join(fixture.workDir, 'compose file.yaml');
    fs.writeFileSync(fileWithSpace, 'services: {}\n');
    const logPath = path.join(fixture.root, 'run.json');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  let fd0 = null;
  try { fd0 = fs.readlinkSync('/proc/self/fd/0'); } catch {}
  fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify({
    args: process.argv.slice(2),
    cwd: process.cwd(),
    ansi: process.env.COMPOSE_ANSI,
    progress: process.env.COMPOSE_PROGRESS,
    stdin: input,
    fd0,
  }));
  process.stdout.write('done\\n');
});
`
    );
    useFakeBin(bin);

    const project = makeLabelProject(fixture, {
      configFiles: [fileWithSpace],
    });
    const lines = [];
    const result = await runCompose(['up', '-d'], {
      project,
      onLine: (line) => lines.push(line),
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    expect(lines).toEqual(['done']);
    const logged = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    expect(logged.args).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      fileWithSpace,
      '--env-file',
      fixture.env1,
      'up',
      '-d',
    ]);
    expect(logged.cwd).toBe(fixture.workDir);
    expect(logged.ansi).toBe('never');
    expect(logged.progress).toBe('plain');
    expect(logged.stdin).toBe('');
    expect(logged.fd0).toBe('/dev/null');
  });

  test('spawns a remembered disk project with the full label identity', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'run.json');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
}));
process.stdout.write('done\\n');
`
    );
    useFakeBin(bin);

    const lines = [];
    const result = await runCompose(['up', '-d'], {
      project: makeRememberedDiskProject(fixture),
      onLine: (line) => lines.push(line),
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    expect(lines).toEqual(['done']);
    const logged = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    expect(logged.args).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      fixture.file1,
      '-f',
      fixture.file2,
      '--env-file',
      fixture.env1,
      'up',
      '-d',
    ]);
    expect(logged.cwd).toBe(fixture.workDir);
  });

  test('spawns a default disk project without -p or env files', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'run.json');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
}));
process.stdout.write('done\\n');
`
    );
    useFakeBin(bin);

    const result = await runCompose(['up', '-d'], {
      project: makeDiskProject(fixture, {
        identity: 'file',
        workingDir: fixture.workDir,
        environmentFiles: [fixture.env1],
      }),
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    const logged = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    expect(logged.args).toEqual([
      'compose',
      '-f',
      fixture.file1,
      'up',
      '-d',
    ]);
    expect(logged.cwd).toBe(fixture.workDir);
  });

  test('spawns a default disk project with all config files in order', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'run.json');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
}));
process.stdout.write('done\\n');
`
    );
    useFakeBin(bin);

    const project = makeDiskProject(fixture, {
      file: {
        path: fixture.file1,
        dir: fixture.workDir,
        filename: 'compose.yaml',
        projectName: 'blog',
        configFiles: [fixture.file1, fixture.file2],
        services: ['web', 'extra'],
        error: null,
      },
    });
    const result = await runCompose(['up', '-d'], {
      project,
      onLine: () => {},
    });

    expect(result).toEqual({ code: 0, cancelled: false });
    const logged = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    expect(logged.args).toEqual([
      'compose',
      '-f',
      fixture.file1,
      '-f',
      fixture.file2,
      'up',
      '-d',
    ]);
    expect(logged.cwd).toBe(fixture.workDir);
  });

  test('returns cancelled without spawning when the signal is already aborted', async () => {
    const cwd = tempDir();
    const marker = path.join(cwd, 'spawned');
    const bin = fakeBin();
    bin.write(
      'docker',
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');`
    );
    useFakeBin(bin);

    const controller = new AbortController();
    controller.abort();

    const result = await runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      signal: controller.signal,
    });

    expect(result).toEqual({ code: null, cancelled: true });
    expect(fs.existsSync(marker)).toBe(false);
  });

  test('aborting kills the whole process group and resolves cancelled', async () => {
    const cwd = tempDir();
    const pidFile = path.join(cwd, 'parent.pid');
    const childPidFile = path.join(cwd, 'child.pid');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
setInterval(() => {}, 1000);
`
    );
    useFakeBin(bin);

    const controller = new AbortController();
    const promise = runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      signal: controller.signal,
    });
    let parentPid;
    let childPid;
    try {
      parentPid = await waitForPid(pidFile);
      childPid = await waitForPid(childPidFile);
      controller.abort();
      const result = await promise;
      expect(result).toEqual({ code: null, cancelled: true });
      expect(await waitForDead(parentPid)).toBe(true);
      expect(await waitForDead(childPid)).toBe(true);
    } finally {
      killIfAlive(parentPid);
      killIfAlive(childPid);
    }
  });

  test('sends SIGTERM then SIGKILL after the grace period for a stubborn group', async () => {
    const cwd = tempDir();
    const pidFile = path.join(cwd, 'parent.pid');
    const childPidFile = path.join(cwd, 'child.pid');
    const termFile = path.join(cwd, 'term');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const child = spawn(
  process.execPath,
  ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'],
  { stdio: 'ignore' }
);
fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
process.on('SIGTERM', () => {
  fs.writeFileSync(${JSON.stringify(termFile)}, 'term');
});
setInterval(() => {}, 1000);
`
    );
    useFakeBin(bin);

    const controller = new AbortController();
    const promise = runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      signal: controller.signal,
      killGraceMs: 150,
    });
    let parentPid;
    let childPid;
    try {
      parentPid = await waitForPid(pidFile);
      childPid = await waitForPid(childPidFile);
      const abortedAt = Date.now();
      controller.abort();
      const result = await promise;
      expect(result).toEqual({ code: null, cancelled: true });
      expect(Date.now() - abortedAt).toBeGreaterThanOrEqual(100);
      expect(fs.existsSync(termFile)).toBe(true);
      expect(await waitForDead(parentPid)).toBe(true);
      expect(await waitForDead(childPid)).toBe(true);
    } finally {
      killIfAlive(parentPid);
      killIfAlive(childPid);
    }
  });

  test('terminateActiveComposeProcessesSync kills active groups', async () => {
    const cwd = tempDir();
    const pidFile = path.join(cwd, 'parent.pid');
    const childPidFile = path.join(cwd, 'child.pid');
    const bin = fakeBin();
    bin.write(
      'docker',
      `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
setInterval(() => {}, 1000);
`
    );
    useFakeBin(bin);

    const promise = runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
    });
    let parentPid;
    let childPid;
    try {
      parentPid = await waitForPid(pidFile);
      childPid = await waitForPid(childPidFile);
      terminateActiveComposeProcessesSync();
      const result = await promise;
      expect(result).toEqual({ code: null, cancelled: false });
      expect(await waitForDead(parentPid)).toBe(true);
      expect(await waitForDead(childPid)).toBe(true);
    } finally {
      killIfAlive(parentPid);
      killIfAlive(childPid);
    }
  });

  test('emits a sanitized stderr line and resolves on spawn error', async () => {
    const cwd = tempDir();
    const bin = fakeBin();
    useFakeBin(bin, { replace: true });

    const lines = [];
    const result = await runCompose(['up', '-d'], {
      cwd,
      file: path.join(cwd, 'compose.yaml'),
      onLine: (line, stream) => lines.push({ line, stream }),
    });

    expect(result).toEqual({ code: null, cancelled: false });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((entry) => entry.stream === 'stderr')).toBe(true);
    expect(lines.map((entry) => entry.line).join('\n')).toMatch(
      /Failed to start Compose|docker|ENOENT/i
    );
    for (const entry of lines) {
      expect(entry.line).not.toContain('\u001b');
      expect(entry.line).not.toContain('\n');
    }
  });
});

describe('compose wrappers', () => {
  test('composeUp and composeRestart use fixed args with a file target and cwd', async () => {
    const cwd = tempDir();
    const file = path.join(cwd, 'compose.yaml');
    const logPath = path.join(cwd, 'calls.log');
    const bin = fakeBin();
    bin.write('docker', logCallScript(logPath));
    useFakeBin(bin);

    expect(await composeUp(file, { cwd })).toEqual({
      code: 0,
      cancelled: false,
    });
    expect(await composeRestart(file, { cwd })).toEqual({
      code: 0,
      cancelled: false,
    });

    const calls = readJsonLines(logPath);
    expect(calls.map((call) => call.args)).toEqual([
      ['compose', '-f', file, 'up', '-d'],
      ['compose', '-f', file, 'restart'],
    ]);
  });

  test('composeDown never includes -v and keeps the label identity', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'calls.log');
    const bin = fakeBin();
    bin.write('docker', logCallScript(logPath));
    useFakeBin(bin);

    const result = await composeDown(makeLabelProject(fixture));

    expect(result).toEqual({ code: 0, cancelled: false });
    const calls = readJsonLines(logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      fixture.file1,
      '-f',
      fixture.file2,
      '--env-file',
      fixture.env1,
      'down',
    ]);
    expect(calls[0].args).not.toContain('-v');
    expect(calls[0].args).not.toContain('--volumes');
    expect(calls[0].args).not.toContain('--remove-orphans');
    expect(calls[0].args).not.toContain('--rmi');
  });

  test('composeRebuild runs build --no-cache then up -d --force-recreate', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'calls.log');
    const bin = fakeBin();
    bin.write('docker', logCallScript(logPath));
    useFakeBin(bin);

    const result = await composeRebuild(makeLabelProject(fixture));

    expect(result).toEqual({ code: 0, cancelled: false });
    const calls = readJsonLines(logPath);
    expect(calls).toHaveLength(2);
    expect(calls[0].args.slice(-2)).toEqual(['build', '--no-cache']);
    expect(calls[1].args.slice(-3)).toEqual(['up', '-d', '--force-recreate']);
    for (const call of calls) {
      expect(call.args).not.toContain('-v');
      expect(call.args).not.toContain('--volumes');
      expect(call.args).not.toContain('--remove-orphans');
      expect(call.args).not.toContain('--rmi');
    }
  });

  test('composeRebuild stops before up when build fails', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'calls.log');
    const bin = fakeBin();
    bin.write(
      'docker',
      logCallScript(
        logPath,
        `if (args.includes('build')) process.exitCode = 1;`
      )
    );
    useFakeBin(bin);

    const result = await composeRebuild(makeLabelProject(fixture));

    expect(result).toEqual({ code: 1, cancelled: false });
    const calls = readJsonLines(logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(-2)).toEqual(['build', '--no-cache']);
  });

  test('composeRebuild stops before up when build is cancelled', async () => {
    const fixture = makeProjectFixture();
    const logPath = path.join(fixture.root, 'calls.log');
    const bin = fakeBin();
    bin.write('docker', logCallScript(logPath));
    useFakeBin(bin);

    const controller = new AbortController();
    controller.abort();
    const result = await composeRebuild(makeLabelProject(fixture), {
      signal: controller.signal,
    });

    expect(result).toEqual({ code: null, cancelled: true });
    expect(readJsonLines(logPath)).toHaveLength(0);
  });
});
