/**
 * @jest-environment jsdom
 */
import React, { useEffect } from 'react';
import { render, act } from '@testing-library/react';
import { jest } from '@jest/globals';

// Mock ink — capture the useInput handler so tests can simulate keypresses.
let _inputHandler = null;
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
  useApp: () => ({ exit: () => {} }),
  useStdout: () => ({
    stdout: { columns: undefined, rows: undefined, on: () => {}, off: () => {} },
  }),
  render: () => ({ unmount: () => {}, waitUntilExit: () => Promise.resolve() }),
}));

// Mock containerActions with inspectable fns for batch assertions.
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

const mockGetLogsStream = jest.fn(() => ({ stop: jest.fn() }));
const mockGetLogsChunk = jest.fn();
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/containerLogs.js',
  () => ({
    getLogsStream: mockGetLogsStream,
    getLogsChunk: mockGetLogsChunk,
    getLogsTail: jest.fn().mockResolvedValue([]),
  })
);

const mockGetContainerDetails = jest.fn();
const mockGetImageEnv = jest.fn();
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/containerInspect.js',
  () => ({
    getContainerDetails: mockGetContainerDetails,
    getImageEnv: mockGetImageEnv,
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

const { useControls } = await import('../src/hooks/useControls.js');
const { STRINGS } = await import('../src/helpers/strings.js');

const LABEL_PROJECT = 'com.docker.compose.project';
const LABEL_SERVICE = 'com.docker.compose.service';

function composeContainer({ id, name, project, service, state = 'running' }) {
  const labels = {};
  if (project !== undefined) labels[LABEL_PROJECT] = project;
  if (service !== undefined) labels[LABEL_SERVICE] = service;
  return {
    id,
    name,
    state,
    status: state === 'running' ? 'Up 1 min' : state,
    labels,
  };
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

function selectableIds(expose) {
  return expose.current.projects.rows.map((row) => row.id);
}

describe('useControls — projects view integration (TASK-13)', () => {
  beforeEach(() => {
    _inputHandler = null;
    for (const fn of [
      mockCreateContainer,
      mockRemoveContainer,
      mockStartContainer,
      mockStopContainer,
      mockRestartContainer,
      mockGetLogsStream,
      mockGetLogsChunk,
      mockGetContainerDetails,
      mockGetImageEnv,
    ]) {
      fn.mockReset();
    }
    mockCreateContainer.mockResolvedValue({ id: 'created', ports: [] });
    mockRemoveContainer.mockResolvedValue(undefined);
    mockStartContainer.mockResolvedValue(undefined);
    mockStopContainer.mockResolvedValue(undefined);
    mockRestartContainer.mockResolvedValue(undefined);
    mockGetLogsStream.mockReturnValue({ stop: jest.fn() });
  });

  test('i starts only stopped/created services of the selected project, reports progress and failures, and unlocks', async () => {
    let resolveCache;
    let rejectDb;
    const cachePromise = new Promise((resolve) => {
      resolveCache = resolve;
    });
    const dbPromise = new Promise((_, reject) => {
      rejectDb = reject;
    });
    mockStartContainer.mockImplementation((id) => {
      if (id === 'cache') return cachePromise;
      if (id === 'db') return dbPromise;
      return Promise.resolve();
    });

    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
      composeContainer({
        id: 'cache',
        name: 'cache',
        project: 'shop',
        service: 'cache',
        state: 'created',
      }),
      { id: 'loose-nginx', name: 'nginx', state: 'running', status: 'Up 1 m' },
    ];

    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    expect(expose.current.activeView).toBe('projects');
    expect(expose.current.context).toBe('projects');
    expect(expose.current.selectedProjectRow.id).toBe('project:shop');

    act(() => {
      triggerInput('i', {});
    });

    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual(['cache']);
    expect(mockStartContainer).not.toHaveBeenCalledWith('api');
    const progressOne = STRINGS.projects.batch.progress(
      'Starting',
      1,
      2,
      'cache'
    );
    expect(expose.current.message).toBe(progressOne);
    expect(expose.current.messageColor).toBe('yellow');
    expect(expose.current.message).not.toMatch(/TASK-\d+/i);

    await act(async () => {
      resolveCache();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual([
      'cache',
      'db',
    ]);
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.progress('Starting', 2, 2, 'db')
    );

    await act(async () => {
      rejectDb(new Error('boom'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual([
      'cache',
      'db',
    ]);
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completedWithFailures(
        'Started',
        1,
        2,
        STRINGS.projects.batch.failureList([{ name: 'db', reason: 'boom' }])
      )
    );
    expect(expose.current.message).toBe(
      'Started 1 of 2. Failed: db (boom).'
    );
    expect(expose.current.messageColor).toBe('red');
    expect(expose.current.message).not.toMatch(/TASK-\d+/i);
  });

  test('eight failed starts use compact service names, first reason and +5 more', async () => {
    const services = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const containers = services.map((service) =>
      composeContainer({
        id: `p1-${service}`,
        name: `p1-${service}-1`,
        project: 'p1',
        service,
        state: 'exited',
      })
    );
    mockStartContainer.mockRejectedValue(
      new Error('port is already allocated')
    );

    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    act(() => {
      triggerInput('i', {});
    });
    await act(async () => {
      for (let i = 0; i < 40; i += 1) {
        await Promise.resolve();
      }
    });

    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual(
      services.map((service) => `p1-${service}`)
    );
    expect(expose.current.message).toBe(
      'Started 0 of 8. Failed: a (port is already allocated), b, c, +5 more.'
    );
    expect(expose.current.message).toContain('+5 more');
    expect(expose.current.message.length).toBeLessThanOrEqual(80);
    for (const service of services) {
      expect(expose.current.message).not.toContain(`p1-${service}-1`);
    }
    expect(expose.current.messageColor).toBe('red');
    expect(expose.current.message).not.toMatch(/TASK-\d+/i);
  });

  test('progress uses the compose service name and keeps a long service name sanitized', async () => {
    let resolveFirst;
    let resolveSecond;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    mockStartContainer.mockImplementation((id) =>
      id === 'c1' ? first : second
    );
    const longService = `long-service-${'x'.repeat(80)}\x1b[31m`;
    const sanitizedLong = longService.replace(/\x1b\[31m/, '');

    const containers = [
      composeContainer({
        id: 'c1',
        name: 'p1-a-1',
        project: 'p1',
        service: 'a',
        state: 'exited',
      }),
      composeContainer({
        id: 'c2',
        name: 'p1-long-1',
        project: 'p1',
        service: longService,
        state: 'exited',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    act(() => {
      triggerInput('i', {});
    });

    expect(expose.current.message).toBe(
      STRINGS.projects.batch.progress('Starting', 1, 2, 'a')
    );
    expect(expose.current.message).toContain('a');
    expect(expose.current.message).not.toContain('p1-a-1');
    expect(expose.current.message).not.toMatch(/\x1b/);

    await act(async () => {
      resolveFirst();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.progress('Starting', 2, 2, sanitizedLong)
    );
    expect(expose.current.message).not.toContain('p1-long-1');
    expect(expose.current.message).not.toMatch(/\x1b/);

    await act(async () => {
      resolveSecond();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completed('Started', 2, 2)
    );
  });

  test('p on the project header stops only running containers', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
      composeContainer({
        id: 'cache',
        name: 'cache',
        project: 'shop',
        service: 'cache',
        state: 'created',
      }),
      composeContainer({
        id: 'worker',
        name: 'worker',
        project: 'shop',
        service: 'worker',
        state: 'running',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    expect(expose.current.selectedProjectRow.id).toBe('project:shop');

    await press('p');
    expect(mockStopContainer.mock.calls.map((c) => c[0])).toEqual([
      'api',
      'worker',
    ]);
    expect(mockStopContainer).not.toHaveBeenCalledWith('db');
    expect(mockStopContainer).not.toHaveBeenCalledWith('cache');
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completed('Stopped', 2, 2)
    );
    expect(expose.current.messageColor).toBe('green');
  });

  test('r on the project header restarts only running/restarting containers', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
      composeContainer({
        id: 'cache',
        name: 'cache',
        project: 'shop',
        service: 'cache',
        state: 'created',
      }),
      composeContainer({
        id: 'worker',
        name: 'worker',
        project: 'shop',
        service: 'worker',
        state: 'restarting',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });

    await press('r');
    expect(mockRestartContainer.mock.calls.map((c) => c[0])).toEqual([
      'api',
      'worker',
    ]);
    expect(mockRestartContainer).not.toHaveBeenCalledWith('db');
    expect(mockRestartContainer).not.toHaveBeenCalledWith('cache');
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completed('Restarted', 2, 2)
    );
    expect(expose.current.messageColor).toBe('green');
  });

  test('p on an exited service row does nothing and says there is nothing to stop', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
      composeContainer({
        id: 'cache',
        name: 'cache',
        project: 'shop',
        service: 'cache',
        state: 'created',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    // rows: project:shop, service api, service cache, service db
    act(() => {
      triggerInput('', { downArrow: true });
    });
    act(() => {
      triggerInput('', { downArrow: true });
    });
    act(() => {
      triggerInput('', { downArrow: true });
    });
    expect(expose.current.selectedProjectRow.id).toBe('container:db');

    await press('p');
    expect(mockStopContainer).not.toHaveBeenCalled();
    expect(expose.current.message).toBe(STRINGS.projects.batch.nothing('stop'));
    expect(expose.current.messageColor).toBe('yellow');
    expect(expose.current.message).toBe('No containers to stop.');
  });

  test('i on a running service row does nothing and says there is nothing to start', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    act(() => {
      triggerInput('', { downArrow: true });
    });
    expect(expose.current.selectedProjectRow.id).toBe('container:api');

    await press('i');
    expect(mockStartContainer).not.toHaveBeenCalled();
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.nothing('start')
    );
    expect(expose.current.message).toBe('No containers to start.');
  });

  test('batch keys on a service row act only on that one container', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
      composeContainer({
        id: 'cache',
        name: 'cache',
        project: 'shop',
        service: 'cache',
        state: 'created',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });

    // Move to the cache service row (created) and start it only.
    act(() => {
      triggerInput('', { downArrow: true });
    });
    act(() => {
      triggerInput('', { downArrow: true });
    });
    expect(expose.current.selectedProjectRow.id).toBe('container:cache');
    await press('i');
    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual(['cache']);
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completed('Started', 1, 1)
    );

    // Move to api (running): r and p act only on api.
    act(() => {
      triggerInput('', { upArrow: true });
    });
    expect(expose.current.selectedProjectRow.id).toBe('container:api');
    await press('r');
    expect(mockRestartContainer.mock.calls.map((c) => c[0])).toEqual(['api']);
    await press('p');
    expect(mockStopContainer.mock.calls.map((c) => c[0])).toEqual(['api']);
    expect(mockStopContainer).not.toHaveBeenCalledWith('cache');
    expect(mockStopContainer).not.toHaveBeenCalledWith('db');
  });

  test('a second batch ignores keys while the first is pending and works after release', async () => {
    let resolveCache;
    const pending = new Promise((resolve) => {
      resolveCache = resolve;
    });
    mockStartContainer.mockImplementation((id) =>
      id === 'cache' ? pending : Promise.resolve()
    );
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
      composeContainer({
        id: 'cache',
        name: 'cache',
        project: 'shop',
        service: 'cache',
        state: 'created',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });

    act(() => {
      triggerInput('i', {});
    });
    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual(['cache']);
    const startedMessage = STRINGS.projects.batch.progress(
      'Starting',
      1,
      2,
      'cache'
    );
    expect(expose.current.message).toBe(startedMessage);

    // While start is in flight, pressing p must not start a stop batch.
    await press('p');
    expect(mockStopContainer).not.toHaveBeenCalled();
    expect(mockStartContainer).toHaveBeenCalledTimes(1);
    expect(expose.current.message).toBe(startedMessage);

    await act(async () => {
      resolveCache();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockStartContainer.mock.calls.map((c) => c[0])).toEqual([
      'cache',
      'db',
    ]);
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completed('Started', 2, 2)
    );
    expect(expose.current.messageColor).toBe('green');

    await press('p');
    expect(mockStopContainer.mock.calls.map((c) => c[0])).toEqual(['api']);
  });

  test('Enter and right toggle collapse; header stays selected and collapse survives a refresh', async () => {
    const initial = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
    ];
    const { expose, rerender } = await mount(initial);
    act(() => {
      triggerInput('', { tab: true });
    });
    expect(selectableIds(expose)).toEqual([
      'project:shop',
      'container:api',
      'container:db',
    ]);

    await press('\r');
    expect(expose.current.projects.collapsed.has('shop')).toBe(true);
    expect(selectableIds(expose)).toEqual(['project:shop']);
    expect(expose.current.selectedProjectRow.id).toBe('project:shop');

    // Refreshed containers array keeps the collapse state.
    const refreshed = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'exited',
      }),
      composeContainer({
        id: 'db',
        name: 'db',
        project: 'shop',
        service: 'db',
        state: 'running',
      }),
    ];
    await act(async () => {
      rerender(<HookTester containers={refreshed} expose={expose} />);
    });
    expect(expose.current.projects.collapsed.has('shop')).toBe(true);
    expect(selectableIds(expose)).toEqual(['project:shop']);
    expect(expose.current.selectedProjectRow.id).toBe('project:shop');

    await press('', { rightArrow: true });
    expect(expose.current.projects.collapsed.has('shop')).toBe(false);
    expect(selectableIds(expose)).toEqual([
      'project:shop',
      'container:api',
      'container:db',
    ]);
    expect(expose.current.selectedProjectRow.id).toBe('project:shop');
  });

  test('navigation skips the loose separator, selecting a loose row works, and l opens only service logs', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
      { id: 'loose-nginx', name: 'nginx', state: 'running', status: 'Up 1 m' },
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    expect(expose.current.projects.rows.map((row) => row.kind)).toEqual([
      'project',
      'service',
      'separator',
      'service',
    ]);

    // l on the project header is not active.
    await press('l');
    expect(mockGetLogsStream).not.toHaveBeenCalled();
    expect(expose.current.showLogs).toBe(false);

    await press('', { downArrow: true });
    expect(expose.current.selectedProjectRow.id).toBe('container:api');
    // The separator has no id and is skipped.
    await press('', { downArrow: true });
    expect(expose.current.selectedProjectRow.id).toBe('container:loose-nginx');
    expect(expose.current.selectedProjectRow.container.id).toBe('loose-nginx');
    expect(expose.current.selectedProjectRow.loose).toBe(true);

    await press('l');
    expect(expose.current.showLogs).toBe(true);
    expect(mockGetLogsStream).toHaveBeenCalledTimes(1);
    expect(mockGetLogsStream.mock.calls[0][0]).toBe('loose-nginx');
  });

  test('selection falls back validly when rows disappear and is null when nothing remains', async () => {
    const initial = [
      composeContainer({
        id: 'a1',
        name: 'a1',
        project: 'alpha',
        service: 'app',
        state: 'running',
      }),
      composeContainer({
        id: 'b1',
        name: 'b1',
        project: 'beta',
        service: 'app',
        state: 'running',
      }),
    ];
    const { expose, rerender } = await mount(initial);
    act(() => {
      triggerInput('', { tab: true });
    });
    // rows: project:alpha, container:a1, project:beta, container:b1
    act(() => {
      triggerInput('', { downArrow: true });
    });
    act(() => {
      triggerInput('', { downArrow: true });
    });
    expect(expose.current.selectedProjectRow.id).toBe('project:beta');

    const withoutBeta = [
      composeContainer({
        id: 'a1',
        name: 'a1',
        project: 'alpha',
        service: 'app',
        state: 'running',
      }),
    ];
    await act(async () => {
      rerender(<HookTester containers={withoutBeta} expose={expose} />);
    });
    expect(expose.current.selectedProjectRow).not.toBeNull();
    expect(expose.current.projects.rows).toContain(
      expose.current.selectedProjectRow
    );
    expect(expose.current.projects.collapsed instanceof Set).toBe(true);

    await act(async () => {
      rerender(<HookTester containers={[]} expose={expose} />);
    });
    expect(expose.current.selectedProjectRow).toBeNull();
    expect(expose.current.projects.collapsed instanceof Set).toBe(true);
  });

  test('project.toggle handler exists and dispatch toggles the selected project', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
    ];
    const { expose } = await mount(containers);
    expect(typeof expose.current.handlers['project.toggle']).toBe('function');
    act(() => {
      triggerInput('', { tab: true });
    });
    act(() => {
      expose.current.dispatch('project.toggle');
    });
    expect(expose.current.projects.collapsed.has('shop')).toBe(true);
  });

  test('control characters in container and label text never leak into batch messages', async () => {
    let rejectBad;
    const pending = new Promise((_, reject) => {
      rejectBad = reject;
    });
    mockStartContainer.mockReturnValue(pending);

    const containers = [
      composeContainer({
        id: 'bad1',
        name: 'db\x1b[31m',
        project: 'shop\x1b[32m',
        service: 'db\x1b[33m',
        state: 'exited',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    expect(expose.current.projects.rows[0].project.name).toBe('shop');
    expect(expose.current.projects.rows[1].service).toBe('db');

    act(() => {
      triggerInput('i', {});
    });
    expect(mockStartContainer).toHaveBeenCalledWith('bad1');
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.progress('Starting', 1, 1, 'db')
    );
    expect(expose.current.message).not.toMatch(/\x1b/);

    await act(async () => {
      rejectBad(new Error('boom'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.completedWithFailures(
        'Started',
        0,
        1,
        STRINGS.projects.batch.failureList([{ name: 'db', reason: 'boom' }])
      )
    );
    expect(expose.current.message).toBe(
      'Started 0 of 1. Failed: db (boom).'
    );
    expect(expose.current.message).not.toMatch(/\x1b/);
    expect(expose.current.messageColor).toBe('red');
  });

  test('batch failure shows the Docker error reason, not its HTTP prefix', async () => {
    mockStartContainer.mockRejectedValue(
      new Error(
        '(HTTP code 500) server error - failed to set up container networking: driver failed programming external connectivity on endpoint NOMBRE (HASH64): Bind for 0.0.0.0:18080 failed: port is already allocated'
      )
    );

    const containers = [
      composeContainer({
        id: 'db1',
        name: 'db1',
        project: 'shop',
        service: 'db',
        state: 'exited',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    await press('i');

    expect(expose.current.message).toBe(
      'Started 0 of 1. Failed: db (port is already allocated).'
    );
    expect(expose.current.message).not.toContain('HTTP code 500');
    expect(expose.current.message).not.toContain('server error');
    expect(expose.current.messageColor).toBe('red');
  });

  test('batch message texts come from STRINGS and contain no task numbers', async () => {
    const containers = [
      composeContainer({
        id: 'api',
        name: 'api',
        project: 'shop',
        service: 'api',
        state: 'running',
      }),
    ];
    const { expose } = await mount(containers);
    act(() => {
      triggerInput('', { tab: true });
    });
    await press('i');
    expect(expose.current.message).toBe(
      STRINGS.projects.batch.nothing('start')
    );
    expect(expose.current.message).toBe('No containers to start.');
    expect(expose.current.message).not.toMatch(/TASK-\d+/i);
  });
});
