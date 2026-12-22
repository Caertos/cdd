/**
 * Real-Ink (Yoga) e2e layout and flow tests for Compose projects at 80
 * columns: rebuild confirmation, long Docker failure output, Ctrl+C
 * cancellation, disk projects and missing Compose.
 *
 * No Docker daemon is touched: Docker-facing hooks and services are mocked
 * and every Compose invocation goes through a fake `docker` binary in a temp
 * PATH. Real temp Compose files provide the label identity.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';
import React from 'react';
import { renderApp, stripAnsi, KEY } from './support/ink.js';
import { installFakeDocker, installFakePath } from './support/fakeDocker.js';
import { STRINGS } from '../../src/helpers/strings.js';

const LABEL_PROJECT = 'com.docker.compose.project';
const LABEL_SERVICE = 'com.docker.compose.service';
const LABEL_WORKING_DIR = 'com.docker.compose.project.working_dir';
const LABEL_CONFIG_FILES = 'com.docker.compose.project.config_files';
const LABEL_ENV_FILE = 'com.docker.compose.project.environment_file';

let containers = [];
let connection = {
  status: 'ok',
  error: null,
  isStale: false,
  nextRetryIn: 0,
  retry: jest.fn(),
};

const launcher = {
  method: null,
  status: 'idle',
  elapsedMs: 0,
  error: null,
  canLaunch: false,
  reset: jest.fn(),
  start: jest.fn(),
  confirm: jest.fn(),
  cancelWait: jest.fn(),
  keepWaiting: jest.fn(),
};

const updater = {
  status: 'idle',
  current: '5.0.0',
  latest: null,
  method: null,
  exitCode: null,
  canSelfUpdate: false,
  openConfirm: jest.fn(),
  confirm: jest.fn(),
  cancel: jest.fn(),
  acknowledge: jest.fn(),
};

await jest.unstable_mockModule('../../src/hooks/useContainers.js', () => ({
  useContainers: () => ({ containers, connection }),
}));
await jest.unstable_mockModule('../../src/hooks/useContainerHealth.js', () => ({
  useContainerHealth: () => ({ health: new Map(), details: new Map() }),
}));
await jest.unstable_mockModule('../../src/hooks/useDockerLauncher.js', () => ({
  useDockerLauncher: () => launcher,
}));
await jest.unstable_mockModule('../../src/hooks/useUpdateCheck.js', () => ({
  useUpdateCheck: () => updater,
}));
await jest.unstable_mockModule(
  '../../src/hooks/useSharedContainerStats.js',
  () => ({
    useSharedContainerStats: () => ({ stats: new Map(), errors: new Map() }),
  })
);
await jest.unstable_mockModule('../../src/hooks/useShellMode.js', () => ({
  useShellMode: () => ({ openShell: jest.fn() }),
}));
await jest.unstable_mockModule(
  '../../src/helpers/dockerService/serviceComponents/containerActions.js',
  () => ({
    createContainer: jest.fn(),
    removeContainer: jest.fn().mockResolvedValue(undefined),
    startContainer: jest.fn().mockResolvedValue(undefined),
    stopContainer: jest.fn().mockResolvedValue(undefined),
    restartContainer: jest.fn().mockResolvedValue(undefined),
  })
);
await jest.unstable_mockModule(
  '../../src/helpers/dockerService/serviceComponents/containerLogs.js',
  () => ({
    getLogsStream: jest.fn(() => ({ stop: jest.fn() })),
    getLogsChunk: jest.fn(),
    getLogsTail: jest.fn().mockResolvedValue([]),
  })
);
await jest.unstable_mockModule(
  '../../src/helpers/dockerService/serviceComponents/containerInspect.js',
  () => ({
    getContainerDetails: jest.fn(),
    getImageEnv: jest.fn(),
    getManyContainerDetails: jest.fn().mockResolvedValue(new Map()),
  })
);
await jest.unstable_mockModule(
  '../../src/helpers/dockerService/dockerService.js',
  () => ({
    docker: { listContainers: jest.fn().mockResolvedValue([]) },
  })
);
await jest.unstable_mockModule(
  '../../src/helpers/dockerService/serviceComponents/imageUtils.js',
  () => ({
    imageExists: jest.fn().mockResolvedValue(true),
    pullImage: jest.fn().mockResolvedValue(undefined),
    previewAutoPorts: jest.fn().mockResolvedValue(null),
  })
);

const { default: App } = await import('../../src/App.jsx');
const { resetComposeAvailabilityCache, terminateActiveComposeProcessesSync } =
  await import('../../src/helpers/composeService.js');

const compose = STRINGS.projects.compose;
const cleanups = [];

function makeConnection() {
  return {
    status: 'ok',
    error: null,
    isStale: false,
    nextRetryIn: 0,
    retry: jest.fn(),
  };
}

function tempDir(prefix = 'cdd-compose-e2e-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function installFakeDockerScript(body, { replace = false } = {}) {
  const stateDir = tempDir('cdd-fake-docker-state-');
  const logPath = path.join(stateDir, 'calls.log');
  const bodyText =
    typeof body === 'function' ? body({ stateDir, logPath }) : body;
  const script = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
${bodyText}
`;
  const fake = installFakeDocker(script, { replace });
  cleanups.push(fake.cleanup);
  return { stateDir, logPath, dir: fake.dir };
}

function readCalls(logPath) {
  if (!fs.existsSync(logPath)) return [];
  const raw = fs.readFileSync(logPath, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line));
}

function setMode(stateDir, mode) {
  fs.writeFileSync(path.join(stateDir, 'mode'), mode);
}

function labelFixture(rawName = 'rebuild-demo') {
  const root = tempDir();
  const workDir = path.join(
    root,
    'a-very-long-project-directory-name-for-layout-tests',
    'nested-segment-one',
    'nested-segment-two',
    'nested-segment-three'
  );
  fs.mkdirSync(workDir, { recursive: true });
  const f1 = path.join(workDir, 'compose.yaml');
  const f2 = path.join(workDir, 'compose.override.yaml');
  const envFile = path.join(workDir, '.env');
  fs.writeFileSync(f1, 'services:\n  web:\n    image: nginx\n');
  fs.writeFileSync(f2, 'services:\n  db:\n    image: postgres\n');
  fs.writeFileSync(envFile, 'A=1\n');
  const labels = {
    [LABEL_PROJECT]: rawName,
    [LABEL_SERVICE]: 'web',
    [LABEL_WORKING_DIR]: workDir,
    [LABEL_CONFIG_FILES]: `${f1},${f2}`,
    [LABEL_ENV_FILE]: envFile,
  };
  const list = [
    {
      id: 'web-1',
      name: `${rawName}-web-1`,
      image: 'nginx:1.27-alpine',
      state: 'running',
      status: 'Up 1 min',
      ports: [],
      labels,
    },
  ];
  return { root, workDir, f1, f2, envFile, containers: list, rawName };
}

function composeScriptBody(projectName) {
  return ({ stateDir }) => `
const modePath = path.join(${JSON.stringify(stateDir)}, 'mode');
const mode = fs.existsSync(modePath)
  ? fs.readFileSync(modePath, 'utf8').trim()
  : 'success';
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
  process.exit(0);
}
if (args.includes('config')) {
  process.stdout.write(JSON.stringify({ name: ${JSON.stringify(projectName)}, services: { web: {}, db: {} } }) + '\\n');
  process.exit(0);
}
if (mode === 'fail') {
  for (let i = 0; i < 40; i += 1) {
    process.stdout.write('progress line ' + i + '\\n');
  }
  process.stderr.write('Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint rebuild-demo-web-1 (hash largo): Bind for 0.0.0.0:18090 failed: port is already allocated\\n');
  process.exit(1);
}
if (mode === 'sleep') {
  const pidPath = path.join(${JSON.stringify(stateDir)}, 'child.pid');
  fs.writeFileSync(pidPath, String(process.pid));
  process.on('SIGTERM', () => process.exit(0));
  setInterval(() => {}, 1000);
} else {
  process.stdout.write('compose done\\n');
  process.exit(0);
}
`;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPid(file, timeoutMs = 5000) {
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

async function waitForDead(pid, timeoutMs = 5000) {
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

const countOccurrences = (text, needle) => text.split(needle).length - 1;

function frameOf(ui) {
  return stripAnsi(ui.lastFrame()).replace(/\n+$/, '');
}

function expectFrameFits(frame, rows) {
  const lines = frame.split('\n');
  expect(lines.length).toBeLessThanOrEqual(rows);
  return lines;
}

function expectHudHidden(frame) {
  expect(frame).not.toContain('[q] Exit');
  expect(frame).not.toContain('? more');
}

async function openReadyProjects(ui, rawName) {
  await ui.waitForText(STRINGS.containerFound(containers.length));
  await ui.press(KEY.tab);
  await ui.waitForText(rawName);
  await ui.waitForText(STRINGS.projects.bindings.rebuild.label);
  // At 80 columns the start note is truncated with an ellipsis on its row.
  await ui.waitForText('Starting containers only starts them');
}

describe('Compose projects e2e layout (real Ink, 80 columns, fake docker)', () => {
  let ui = null;

  beforeEach(() => {
    containers = [];
    connection = makeConnection();
    resetComposeAvailabilityCache();
  });

  afterEach(() => {
    if (ui) ui.unmount();
    ui = null;
    terminateActiveComposeProcessesSync();
    resetComposeAvailabilityCache();
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop();
      try {
        cleanup();
      } catch {
        // Best-effort cleanup.
      }
    }
  });

  test.each([15, 24])(
    'rows=%i rebuild confirmation and long Docker failure fit with one hint',
    async (rows) => {
      const fixture = labelFixture();
      containers = fixture.containers;
      const fake = installFakeDockerScript(
        composeScriptBody(fixture.rawName)
      );
      setMode(fake.stateDir, 'fail');

      ui = renderApp(<App rows={rows} />, { columns: 80 });
      await openReadyProjects(ui, fixture.rawName);

      const readyFrame = frameOf(ui);
      expectFrameFits(readyFrame, rows);
      const hudLine = readyFrame
        .split('\n')
        .find((line) => line.includes('? more'));
      expect(hudLine).toBeDefined();
      expect(hudLine).toContain(STRINGS.projects.bindings.rebuild.label);

      await ui.press('b');
      await ui.waitForText('build --no-cache');
      await ui.waitForText('up -d --force-recreate');
      await ui.waitForText(compose.confirmKeys);

      let frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain('build --no-cache');
      expect(frame).toContain('up -d --force-recreate');
      expect(frame).toContain(compose.rebuildNotice);
      expect(frame).toContain('…');
      expect(frame).toContain('rebuild-demo');
      expect(countOccurrences(frame, '[Enter] Run')).toBe(1);
      expect(countOccurrences(frame, '[Esc] Cancel')).toBe(1);
      expect(countOccurrences(frame, '[Enter]')).toBe(1);
      expect(countOccurrences(frame, '[Esc]')).toBe(1);
      expectHudHidden(frame);

      await ui.press(KEY.enter);
      await ui.waitForText('port is already allocated', { timeout: 10000 });

      frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain('port is already allocated');
      expect(frame).toContain(compose.failed(1));
      expect(countOccurrences(frame, compose.failed(1))).toBe(1);
      expect(countOccurrences(frame, '[Enter] Back')).toBe(1);
      expect(countOccurrences(frame, '[Esc] Back')).toBe(1);
      expect(countOccurrences(frame, '[Enter]')).toBe(1);
      expect(countOccurrences(frame, '[Esc]')).toBe(1);
      expectHudHidden(frame);

      const calls = readCalls(fake.logPath);
      const buildCall = calls.find((call) => call.args.includes('build'));
      expect(buildCall).toBeDefined();
      expect(buildCall.args).toEqual([
        'compose',
        '-p',
        fixture.rawName,
        '-f',
        fixture.f1,
        '-f',
        fixture.f2,
        '--env-file',
        fixture.envFile,
        'build',
        '--no-cache',
      ]);
      expect(buildCall.cwd).toBe(fixture.workDir);
      expect(calls.some((call) => call.args.includes('up'))).toBe(false);

      await ui.press(KEY.enter);
      await ui.waitForText(STRINGS.projects.bindings.rebuild.label);
      frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).not.toContain(compose.failed(1));
    }
  );

  test.each([15, 24])(
    'rows=%i running shows Ctrl+C and cancels without leaving CDD',
    async (rows) => {
      const fixture = labelFixture();
      containers = fixture.containers;
      const fake = installFakeDockerScript(
        composeScriptBody(fixture.rawName)
      );
      setMode(fake.stateDir, 'sleep');
      const pidRef = { value: null };
      cleanups.push(() => killIfAlive(pidRef.value));

      ui = renderApp(<App rows={rows} />, { columns: 80 });
      await openReadyProjects(ui, fixture.rawName);

      await ui.press('b');
      await ui.waitForText(compose.confirmKeys);
      await ui.press(KEY.enter);
      await ui.waitForText(compose.runningKeys);

      let frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain(compose.runningKeys);
      expect(countOccurrences(frame, '[Ctrl+C] Cancel')).toBe(1);
      expectHudHidden(frame);

      const pid = await waitForPid(path.join(fake.stateDir, 'child.pid'));
      pidRef.value = pid;
      expect(isAlive(pid)).toBe(true);

      await ui.press(KEY.ctrlC);
      await ui.waitForText('Cancelled', { timeout: 10000 });

      frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain(compose.cancelled);
      expect(frame).toContain('partially up');
      expect(countOccurrences(frame, '[Enter] Back')).toBe(1);
      expect(countOccurrences(frame, '[Esc] Back')).toBe(1);
      expect(countOccurrences(frame, '[Enter]')).toBe(1);
      expect(countOccurrences(frame, '[Esc]')).toBe(1);
      expectHudHidden(frame);
      expect(frame).toContain('CDD');
      expect(await waitForDead(pid)).toBe(true);

      await ui.press(KEY.enter);
      await ui.waitForText(STRINGS.projects.bindings.rebuild.label);
      frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain(fixture.rawName);
    }
  );

  test.each([15, 24])(
    'rows=%i disk project with compose.yaml shows In this folder and detail',
    async (rows) => {
      const root = tempDir();
      const projectDir = path.join(root, 'disk-demo');
      fs.mkdirSync(projectDir, { recursive: true });
      fs.writeFileSync(
        path.join(projectDir, 'compose.yaml'),
        'services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n'
      );
      const originalCwd = process.cwd();
      process.chdir(projectDir);
      cleanups.push(() => process.chdir(originalCwd));
      installFakeDockerScript(`
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
  process.exit(0);
}
if (args.includes('config')) {
  process.stdout.write(JSON.stringify({ name: 'disk-demo', services: { web: {}, db: {} } }) + '\\n');
  process.exit(0);
}
process.exit(1);
`);
      containers = [];

      ui = renderApp(<App rows={rows} />, { columns: 80 });
      await ui.waitForText(STRINGS.containerFound(0));
      await ui.press(KEY.tab);
      await ui.waitForText(STRINGS.projects.inThisFolder);
      await ui.waitForText(STRINGS.projects.summary.never());
      await ui.waitForText('compose.yaml · 2 services defined');

      const frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain('In this folder');
      expect(frame).toContain('disk-demo');
      expect(frame).toContain('never started');
      expect(frame).toContain('compose.yaml · 2 services defined');
    }
  );

  test.each([15, 24])(
    'rows=%i broken disk YAML stays visible with its error',
    async (rows) => {
      const root = tempDir();
      const projectDir = path.join(root, 'broken-demo');
      fs.mkdirSync(projectDir, { recursive: true });
      fs.writeFileSync(
        path.join(projectDir, 'compose.yaml'),
        'services:\n  web: [unterminated\n'
      );
      const originalCwd = process.cwd();
      process.chdir(projectDir);
      cleanups.push(() => process.chdir(originalCwd));
      installFakeDockerScript(`
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
  process.exit(0);
}
if (args.includes('config')) {
  process.stderr.write("yaml: line 2: could not find expected ':'\\n");
  process.exit(1);
}
process.exit(1);
`);
      containers = [];

      ui = renderApp(<App rows={rows} />, { columns: 80 });
      await ui.waitForText(STRINGS.containerFound(0));
      await ui.press(KEY.tab);
      await ui.waitForText(STRINGS.projects.inThisFolder);
      await ui.waitForText(STRINGS.projects.summary.never());
      await ui.waitForText('could not find expected');

      const frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain('In this folder');
      expect(frame).toContain('broken-demo');
      expect(frame).toContain('never started');
      expect(frame).toContain('compose.yaml');
      expect(frame).toContain('could not find expected');
    }
  );

  test.each([15, 24])(
    'rows=%i missing Compose explains why and hides Compose keys',
    async (rows) => {
      const emptyBin = tempDir('cdd-empty-path-');
      const restore = installFakePath(emptyBin, { replace: true });
      cleanups.push(restore);
      containers = [
        {
          id: 'api-1',
          name: 'shop-api-1',
          image: 'nginx:1.27-alpine',
          state: 'running',
          status: 'Up 1 min',
          ports: [],
          labels: {
            [LABEL_PROJECT]: 'shop',
            [LABEL_SERVICE]: 'api',
          },
        },
      ];

      ui = renderApp(<App rows={rows} />, { columns: 80 });
      await ui.waitForText(STRINGS.containerFound(1));
      await ui.press(KEY.tab);
      await ui.waitForText(compose.unavailable);
      await ui.waitForText(compose.unavailableHint);

      const frame = frameOf(ui);
      expectFrameFits(frame, rows);
      expect(frame).toContain(compose.unavailable);
      expect(frame).toContain(compose.unavailableHint);
      expect(frame).toContain(STRINGS.projects.bindings.restart.label);
      expect(frame).not.toContain(STRINGS.projects.bindings.rebuild.label);
    }
  );
});
