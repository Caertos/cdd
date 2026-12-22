/**
 * @jest-environment jsdom
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React, { useEffect } from 'react';
import { render, act } from '@testing-library/react';
import { jest } from '@jest/globals';

// Mock ink — capture useInput and spy the Ink exit so Ctrl+C behaviour can be
// asserted without a terminal.
let _inputHandler = null;
const mockExit = jest.fn();
const triggerInput = (input, key = {}) => {
  if (_inputHandler) _inputHandler(input, key);
};
const MockBox = ({ children, ...props }) =>
  React.createElement('div', props, children);
const MockText = ({ children }) => React.createElement('span', null, children);
const MockSpacer = () => React.createElement('div', null);
await jest.unstable_mockModule('ink', () => ({
  Box: MockBox,
  Text: MockText,
  Spacer: MockSpacer,
  useInput: (fn) => {
    _inputHandler = fn;
  },
  useApp: () => ({ exit: mockExit }),
  useStdout: () => ({
    stdout: { columns: undefined, rows: undefined, on: () => {}, off: () => {} },
  }),
  render: () => ({ unmount: () => {}, waitUntilExit: () => Promise.resolve() }),
}));

// Mock the Docker-backed modules so no socket or real container action is
// touched.
const mockCreateContainer = jest.fn();
const mockRemoveContainer = jest.fn();
const mockStartContainer = jest.fn();
const mockStopContainer = jest.fn();
const mockRestartContainer = jest.fn();
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/containerActions.js',
  () => ({
    createContainer: mockCreateContainer,
    removeContainer: mockRemoveContainer,
    startContainer: mockStartContainer,
    stopContainer: mockStopContainer,
    restartContainer: mockRestartContainer,
  })
);
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/containerLogs.js',
  () => ({
    getLogsStream: jest.fn(() => ({ stop: jest.fn() })),
    getLogsChunk: jest.fn(),
    getLogsTail: jest.fn().mockResolvedValue([]),
  })
);
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/containerInspect.js',
  () => ({
    getContainerDetails: jest.fn(),
    getImageEnv: jest.fn(),
    getManyContainerDetails: jest.fn().mockResolvedValue(new Map()),
  })
);
await jest.unstable_mockModule('../src/hooks/useShellMode.js', () => ({
  useShellMode: () => ({ openShell: jest.fn() }),
}));
await jest.unstable_mockModule(
  '../src/helpers/dockerService/dockerService.js',
  () => ({
    docker: { listContainers: jest.fn().mockResolvedValue([]) },
  })
);
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/imageUtils.js',
  () => ({
    imageExists: jest.fn().mockResolvedValue(true),
    pullImage: jest.fn().mockResolvedValue(undefined),
    previewAutoPorts: jest.fn().mockResolvedValue(null),
  })
);

let appContainers = [];
let appConnection = {
  status: 'ok',
  error: null,
  isStale: false,
  nextRetryIn: 0,
  retry: jest.fn(),
};
await jest.unstable_mockModule('../src/hooks/useContainers.js', () => ({
  useContainers: () => ({
    containers: appContainers,
    connection: appConnection,
  }),
}));
await jest.unstable_mockModule('../src/hooks/useContainerHealth.js', () => ({
  useContainerHealth: () => ({ health: new Map(), details: new Map() }),
}));
await jest.unstable_mockModule('../src/hooks/useDockerLauncher.js', () => ({
  useDockerLauncher: () => ({
    method: null,
    status: 'idle',
    elapsedMs: 0,
    error: null,
    canLaunch: false,
    reset: jest.fn(),
  }),
}));
await jest.unstable_mockModule(
  '../src/hooks/useSharedContainerStats.js',
  () => ({
    useSharedContainerStats: () => ({ stats: new Map(), errors: new Map() }),
  })
);

const { useControls } = await import('../src/hooks/useControls.js');
const { STRINGS } = await import('../src/helpers/strings.js');
const { default: App } = await import('../src/App.jsx');
const { resetComposeAvailabilityCache, terminateActiveComposeProcessesSync } =
  await import('../src/helpers/composeService.js');
const { createFakeDockerEnv, installFakePath } = await import(
  './support/fakeDocker.js'
);

const cleanups = [];

afterEach(() => {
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
  _inputHandler = null;
  jest.useRealTimers();
});

beforeEach(() => {
  _inputHandler = null;
  mockExit.mockReset();
  for (const fn of [
    mockCreateContainer,
    mockRemoveContainer,
    mockStartContainer,
    mockStopContainer,
    mockRestartContainer,
  ]) {
    fn.mockReset();
  }
  mockStartContainer.mockResolvedValue(undefined);
  mockStopContainer.mockResolvedValue(undefined);
  mockRestartContainer.mockResolvedValue(undefined);
  resetComposeAvailabilityCache();
});

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdd-flow-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function installFakeDocker(body) {
  const bin = createFakeDockerEnv();
  cleanups.push(() => bin.cleanup());
  const stateDir = tempDir();
  const logPath = path.join(stateDir, 'calls.log');
  const bodyText =
    typeof body === 'function' ? body({ logPath, stateDir }) : body;
  bin.write(
    'docker',
    `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({
  args,
  cwd: process.cwd(),
}) + '\\n');
${bodyText}
`
  );
  const restore = bin.install();
  cleanups.push(restore);
  return { bin, logPath, stateDir };
}

function readCalls(logPath) {
  if (!fs.existsSync(logPath)) return [];
  const raw = fs.readFileSync(logPath, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line));
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPid(file, timeoutMs = 4000) {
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

async function waitForDead(pid, timeoutMs = 4000) {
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

async function waitFor(predicate, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await act(async () => {
      await delay(15);
    });
  }
  throw new Error('Timed out waiting for condition');
}

function HookTester({ containers, expose, overrides }) {
  const hook = useControls(containers, overrides);
  useEffect(() => {
    if (expose) expose.current = hook;
  });
  return null;
}

async function mount(containers, overrides = {}) {
  const expose = { current: null };
  const utils = render(
    <HookTester containers={containers} expose={expose} overrides={overrides} />
  );
  await act(async () => {});
  return { expose, ...utils };
}

async function press(input, key = {}) {
  await act(async () => {
    triggerInput(input, key);
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }
  });
}

const CONNECTION = () => ({
  status: 'ok',
  error: null,
  isStale: false,
  nextRetryIn: 0,
  retry: jest.fn(),
});

const DOCKER_READY = `
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
} else if (args.includes('config')) {
  process.stdout.write(JSON.stringify({ name: 'demo', services: { web: {}, db: {} } }) + '\\n');
} else {
  process.stdout.write('compose output line\\n');
}
`;

function labelFixture(rawName = 'cddt-nuevo') {
  const root = tempDir();
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const f1 = path.join(workDir, 'compose.yaml');
  const f2 = path.join(workDir, 'compose.override.yaml');
  const envFile = path.join(workDir, '.env');
  fs.writeFileSync(f1, 'services:\n  web:\n    image: nginx\n');
  fs.writeFileSync(f2, 'services:\n  db:\n    image: postgres\n');
  fs.writeFileSync(envFile, 'A=1\n');
  const labels = {
    'com.docker.compose.project': rawName,
    'com.docker.compose.service': 'web',
    'com.docker.compose.project.working_dir': workDir,
    'com.docker.compose.project.config_files': `${f1},${f2}`,
    'com.docker.compose.project.environment_file': envFile,
  };
  const containers = [
    {
      id: 'web-1',
      name: `${rawName}-web-1`,
      state: 'running',
      status: 'Up 1 min',
      labels,
    },
  ];
  return { root, workDir, f1, f2, envFile, labels, containers, rawName };
}

async function reachReadyProject(expose) {
  await press('', { tab: true });
  expect(expose.current.activeView).toBe('projects');
  await waitFor(
    () =>
      expose.current.composeAvailability?.available === true &&
      expose.current.projectComposeReady === true
  );
}

describe('Compose projects flow with fake docker', () => {
  test('label project: U confirms exact identity, runs, refreshes and dismisses', async () => {
    const fixture = labelFixture('cddt-nuevo');
    const fake = installFakeDocker(DOCKER_READY);
    const connection = CONNECTION();
    const { expose } = await mount(fixture.containers, { connection });

    await reachReadyProject(expose);
    expect(expose.current.selectedProjectRow.id).toBe('project:cddt-nuevo');

    const hudIds = expose.current.keymapBindings.map((b) => b.id);
    expect(hudIds).toEqual(
      expect.arrayContaining([
        'project.compose.up',
        'project.compose.down',
        'project.compose.restart',
        'project.compose.rebuild',
      ])
    );
    const hud = Object.fromEntries(
      expose.current.keymapBindings.map((b) => [b.id, b])
    );
    expect(hud['project.compose.up'].label).toBe(
      STRINGS.projects.bindings.up.label
    );
    expect(hud['project.compose.down'].label).toBe(
      STRINGS.projects.bindings.down.label
    );
    expect(hud['project.compose.restart'].label).toBe(
      STRINGS.projects.bindings.composeRestart.label
    );
    expect(hud['project.compose.rebuild'].label).toBe(
      STRINGS.projects.bindings.rebuild.label
    );

    await press('?');
    expect(expose.current.showHelp).toBe(true);
    expect(expose.current.helpBindings.map((b) => b.id)).toEqual(
      expect.arrayContaining([
        'project.compose.up',
        'project.compose.down',
        'project.compose.restart',
        'project.compose.rebuild',
      ])
    );
    await press('?');
    expect(expose.current.showHelp).toBe(false);

    await press('u');
    expect(expose.current.composeRunner.status).toBe('confirming');
    expect(expose.current.compose).toBe(expose.current.composeRunner);
    const expectedUp = `docker compose -p ${fixture.rawName} -f ${fixture.f1} -f ${fixture.f2} --env-file ${fixture.envFile} up -d`;
    expect(expose.current.composeRunner.command).toBe(expectedUp);
    expect(expose.current.composeRunner.command).toContain(
      `-p ${fixture.rawName} -f ${fixture.f1} -f ${fixture.f2} --env-file ${fixture.envFile} up -d`
    );
    expect(readCalls(fake.logPath).some((c) => c.args.includes('up'))).toBe(
      false
    );

    const configCallsBefore = readCalls(fake.logPath).filter((c) =>
      c.args.includes('config')
    ).length;
    await press('', { return: true });
    expect(expose.current.composeRunner.status).toBe('running');
    await waitFor(() => expose.current.composeRunner.status === 'done');
    expect(expose.current.composeRunner.exitCode).toBe(0);
    expect(expose.current.composeRunner.lines).toContain(
      'compose output line'
    );

    const upCall = readCalls(fake.logPath).find((c) => c.args.includes('up'));
    expect(upCall.args).toEqual([
      'compose',
      '-p',
      fixture.rawName,
      '-f',
      fixture.f1,
      '-f',
      fixture.f2,
      '--env-file',
      fixture.envFile,
      'up',
      '-d',
    ]);
    expect(upCall.cwd).toBe(fixture.workDir);

    expect(connection.retry).toHaveBeenCalledTimes(1);
    await waitFor(
      () =>
        readCalls(fake.logPath).filter((c) => c.args.includes('config'))
          .length > configCallsBefore
    );

    await press('', { return: true });
    expect(expose.current.composeRunner.status).toBe('idle');
  });

  test('D and B confirmations show safe commands and Esc executes nothing', async () => {
    const fixture = labelFixture('cddt-nuevo');
    const fake = installFakeDocker(DOCKER_READY);
    const { expose } = await mount(fixture.containers, {
      connection: CONNECTION(),
    });
    await reachReadyProject(expose);

    await press('d');
    expect(expose.current.composeRunner.status).toBe('confirming');
    const downCommand = expose.current.composeRunner.command;
    expect(downCommand).toContain(' down');
    expect(downCommand).not.toMatch(
      /(^|\s)(-v|--volumes|--remove-orphans|--rmi)(\s|$)/
    );
    expect(expose.current.composeRunner.commands[0]).toContain(
      `-p ${fixture.rawName}`
    );
    await press('', { escape: true });
    expect(expose.current.composeRunner.status).toBe('idle');
    await act(async () => {
      await delay(40);
    });
    expect(readCalls(fake.logPath).some((c) => c.args.includes('down'))).toBe(
      false
    );

    await press('b');
    expect(expose.current.composeRunner.status).toBe('confirming');
    expect(expose.current.composeRunner.commands).toHaveLength(2);
    expect(expose.current.composeRunner.commands[0]).toContain(
      'build --no-cache'
    );
    expect(expose.current.composeRunner.commands[1]).toContain(
      'up -d --force-recreate'
    );
    expect(expose.current.composeRunner.command).toContain(
      'build --no-cache'
    );
    expect(expose.current.composeRunner.command).toContain(
      'up -d --force-recreate'
    );
    await press('', { escape: true });
    expect(expose.current.composeRunner.status).toBe('idle');
    await act(async () => {
      await delay(40);
    });
    expect(readCalls(fake.logPath).some((c) => c.args.includes('build'))).toBe(
      false
    );
  });

  test('service and loose rows hide compose actions and R runs the existing container action', async () => {
    installFakeDocker(`
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
}
`);
    const containers = [
      {
        id: 'api',
        name: 'api',
        state: 'running',
        status: 'Up 1 min',
        labels: {
          'com.docker.compose.project': 'shop',
          'com.docker.compose.service': 'api',
        },
      },
      {
        id: 'loose-1',
        name: 'naked',
        state: 'running',
        status: 'Up 1 min',
        labels: {},
      },
    ];
    const { expose } = await mount(containers, {
      connection: CONNECTION(),
    });
    await press('', { tab: true });
    await waitFor(
      () => expose.current.composeAvailability?.available === true
    );

    await press('', { downArrow: true });
    expect(expose.current.selectedProjectRow.kind).toBe('service');
    let ids = expose.current.keymapBindings.map((b) => b.id);
    expect(ids).not.toContain('project.compose.up');
    expect(ids).not.toContain('project.compose.down');
    expect(ids).not.toContain('project.compose.restart');
    expect(ids).not.toContain('project.compose.rebuild');
    expect(ids).toContain('container.restart');

    await press('r');
    expect(mockRestartContainer.mock.calls.map((c) => c[0])).toEqual(['api']);

    await press('', { downArrow: true });
    expect(expose.current.selectedProjectRow.kind).toBe('service');
    expect(expose.current.selectedProjectRow.loose).toBe(true);
    ids = expose.current.keymapBindings.map((b) => b.id);
    expect(ids).not.toContain('project.compose.up');
    expect(ids).not.toContain('project.compose.down');
    expect(ids).not.toContain('project.compose.rebuild');
    expect(ids).toContain('container.restart');
    await press('r');
    expect(mockRestartContainer.mock.calls.map((c) => c[0])).toEqual([
      'api',
      'loose-1',
    ]);
  });

  test('missing Compose hides compose keys, explains why and keeps R as batch restart', async () => {
    const empty = tempDir();
    const restore = installFakePath(empty, { replace: true });
    cleanups.push(restore);
    const fixture = labelFixture('cddt-nuevo');
    const { expose } = await mount(fixture.containers, {
      connection: CONNECTION(),
    });
    await press('', { tab: true });
    await waitFor(
      () => expose.current.composeAvailability?.available === false
    );

    expect(expose.current.composeUnavailable).toBe(true);
    expect(expose.current.projectComposeReady).toBe(false);
    expect(expose.current.projectFileUnavailable).toBe(false);
    expect(expose.current.projectsNoticeLines).toBe(2);
    const ids = expose.current.keymapBindings.map((b) => b.id);
    expect(ids).not.toContain('project.compose.up');
    expect(ids).not.toContain('project.compose.down');
    expect(ids).not.toContain('project.compose.restart');
    expect(ids).not.toContain('project.compose.rebuild');
    expect(ids).toContain('container.restart');
    const restart = expose.current.keymapBindings.find(
      (b) => b.id === 'container.restart'
    );
    expect(restart.keys).toEqual(['r', 'R', 'shift+R']);

    await press('r');
    expect(mockRestartContainer.mock.calls.map((c) => c[0])).toEqual([
      'web-1',
    ]);
  });

  test('inaccessible label project file explains itself and keeps R as batch restart', async () => {
    installFakeDocker(`
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
}
`);
    const containers = [
      {
        id: 'api',
        name: 'api',
        state: 'running',
        status: 'Up 1 min',
        labels: {
          'com.docker.compose.project': 'shop',
          'com.docker.compose.service': 'api',
          'com.docker.compose.project.working_dir': '/not/a/real/dir',
          'com.docker.compose.project.config_files': '/not/a/real/compose.yaml',
        },
      },
    ];
    const { expose } = await mount(containers, {
      connection: CONNECTION(),
    });
    await press('', { tab: true });
    await waitFor(
      () => expose.current.composeAvailability?.available === true
    );
    expect(expose.current.composeUnavailable).toBe(false);
    expect(expose.current.projectComposeReady).toBe(false);
    expect(expose.current.projectFileUnavailable).toBe(true);
    expect(expose.current.projectsNoticeLines).toBe(1);
    const ids = expose.current.keymapBindings.map((b) => b.id);
    expect(ids).not.toContain('project.compose.up');
    expect(ids).not.toContain('project.compose.down');
    expect(ids).not.toContain('project.compose.restart');
    expect(ids).not.toContain('project.compose.rebuild');
    expect(ids).toContain('container.restart');

    await press('r');
    expect(mockRestartContainer.mock.calls.map((c) => c[0])).toEqual(['api']);
  });

  test('Ctrl+C while running cancels the process group without exiting CDD and blocks batches', async () => {
    const fixture = labelFixture('cddt-nuevo');
    fixture.containers[0].state = 'exited';
    let parentPidFile;
    let childPidFile;
    installFakeDocker(({ stateDir }) => {
      parentPidFile = path.join(stateDir, 'parent.pid');
      childPidFile = path.join(stateDir, 'child.pid');
      return `
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
} else if (args.includes('config')) {
  process.stdout.write(JSON.stringify({ name: 'demo', services: { web: {} } }) + '\\n');
} else if (args.includes('up')) {
  const { spawn } = require('node:child_process');
  fs.writeFileSync(${JSON.stringify(parentPidFile)}, String(process.pid));
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000);"], { stdio: 'ignore' });
  fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
  process.on('SIGTERM', () => process.exit(0));
  setInterval(() => {}, 1000);
}
`;
    });
    const { expose } = await mount(fixture.containers, {
      connection: CONNECTION(),
    });
    await reachReadyProject(expose);

    await press('u');
    await press('', { return: true });
    expect(expose.current.composeRunner.status).toBe('running');
    const parentPid = await waitForPid(parentPidFile);
    const childPid = await waitForPid(childPidFile);
    cleanups.push(() => killIfAlive(parentPid));
    cleanups.push(() => killIfAlive(childPid));
    expect(isAlive(parentPid)).toBe(true);
    expect(isAlive(childPid)).toBe(true);

    await press('i');
    await act(async () => {
      expose.current.dispatch('container.start');
    });
    expect(mockStartContainer).not.toHaveBeenCalled();
    expect(mockStopContainer).not.toHaveBeenCalled();
    expect(mockRestartContainer).not.toHaveBeenCalled();

    await press('c', { ctrl: true });
    await waitFor(
      () => expose.current.composeRunner.status === 'cancelled'
    );
    expect(expose.current.composeRunner.cancelRequested).toBe(true);
    expect(expose.current.activeView).toBe('projects');
    expect(await waitForDead(parentPid)).toBe(true);
    expect(await waitForDead(childPid)).toBe(true);

    await act(async () => {
      await delay(550);
    });
    expect(mockExit).not.toHaveBeenCalled();

    await press('', { return: true });
    expect(expose.current.composeRunner.status).toBe('idle');
  });

  test('Ctrl+C outside a running Compose command still triggers the exit path', async () => {
    installFakeDocker(DOCKER_READY);
    const { expose } = await mount(
      [
        {
          id: 'plain',
          name: 'plain',
          state: 'running',
          status: 'Up',
          labels: {},
        },
      ],
      { connection: CONNECTION() }
    );
    expect(expose.current.activeView).toBe('containers');
    jest.useFakeTimers();
    act(() => {
      triggerInput('c', { ctrl: true });
    });
    act(() => {
      jest.advanceTimersByTime(600);
    });
    expect(mockExit).toHaveBeenCalledTimes(1);
  });

  test('App hides the bottom HUD while the process panel is active at 80x15 and 80x24', async () => {
    for (const rows of [15, 24]) {
      const fixture = labelFixture('cddt-nuevo');
      installFakeDocker(DOCKER_READY);
      appContainers = fixture.containers;
      appConnection = CONNECTION();
      const utils = render(<App rows={rows} />);
      await act(async () => {});

      await press('', { tab: true });
      await waitFor(
        () =>
          utils.queryByText(STRINGS.projects.bindings.rebuild.label) !== null
      );

      await press('b');
      const text = utils.container.textContent;
      expect(text).toContain(STRINGS.projects.compose.confirmKeys);
      expect(text).toContain('build --no-cache');
      expect(text).toContain('up -d --force-recreate');
      expect(text).toContain(STRINGS.projects.compose.rebuildNotice);
      expect(text.match(/\[Enter\]/g)).toHaveLength(1);
      expect(text.match(/\[Esc\]/g)).toHaveLength(1);
      expect(
        utils.queryByText(STRINGS.projects.bindings.rebuild.label)
      ).toBeNull();

      await press('', { escape: true });
      expect(
        utils.queryByText(STRINGS.projects.bindings.rebuild.label)
      ).toBeTruthy();
      utils.unmount();
      await act(async () => {});
    }
  });
});

describe('entry point cleanup wiring', () => {
  test('index.js disables Ink Ctrl+C handling and installs signal cleanup', () => {
    const source = fs.readFileSync(
      path.resolve('src/index.js'),
      'utf8'
    );
    expect(source).toContain('exitOnCtrlC: false');
    expect(source).toContain('terminateActiveComposeProcessesSync');
    expect(source).toContain("'exit'");
    expect(source).toContain("'SIGTERM'");
    expect(source).toContain("'SIGHUP'");
  });
});
