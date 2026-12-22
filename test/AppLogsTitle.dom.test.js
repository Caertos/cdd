/**
 * @jest-environment jsdom
 */
import React from 'react';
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

// Mock the Docker-backed modules so no socket or child process is touched.
await jest.unstable_mockModule(
  '../src/helpers/dockerService/serviceComponents/containerActions.js',
  () => ({
    createContainer: jest.fn(),
    removeContainer: jest.fn().mockResolvedValue(undefined),
    startContainer: jest.fn().mockResolvedValue(undefined),
    stopContainer: jest.fn().mockResolvedValue(undefined),
    restartContainer: jest.fn().mockResolvedValue(undefined),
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

const LABEL_PROJECT = 'com.docker.compose.project';
const LABEL_SERVICE = 'com.docker.compose.service';

const plainContainer = (id, name) => ({
  id,
  name,
  image: 'nginx:1.27-alpine',
  state: 'running',
  status: 'Up 1 min',
  ports: [],
  labels: {},
});

const composeContainer = (id, name, project, service, state = 'running') => ({
  id,
  name,
  image: 'nginx:1.27-alpine',
  state,
  status: state === 'running' ? 'Up 1 min' : state,
  ports: [],
  labels: { [LABEL_PROJECT]: project, [LABEL_SERVICE]: service },
});

let containersList = [];

const connection = {
  status: 'ok',
  error: null,
  isStale: false,
  nextRetryIn: 0,
  retry: jest.fn(),
};

await jest.unstable_mockModule('../src/hooks/useContainers.js', () => ({
  useContainers: () => ({ containers: containersList, connection }),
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

await jest.unstable_mockModule('../src/hooks/useTerminalHeight.js', () => ({
  useTerminalHeight: (rows) => rows,
  DEFAULT_TERMINAL_ROWS: 24,
}));

await jest.unstable_mockModule(
  '../src/hooks/useSharedContainerStats.js',
  () => ({
    useSharedContainerStats: () => ({ stats: new Map(), errors: new Map() }),
  })
);

// Imported after the mocks; the mock factories read them only at render time.
const { STRINGS } = await import('../src/helpers/strings.js');
const { default: App } = await import('../src/App.jsx');

const setup = async () => {
  const utils = render(<App rows={24} />);
  await act(async () => {});
  return utils;
};

const press = (input, key = {}) => {
  act(() => {
    triggerInput(input, key);
  });
};

/** The text of the row the selection marker sits in. */
const markedRowText = (getByText) =>
  getByText('➤').closest('div').parentElement.textContent;

beforeEach(() => {
  _inputHandler = null;
  containersList = [];
});

afterEach(() => {
  _inputHandler = null;
});

describe('App — the logs title keeps the opened container (DEFECT B)', () => {
  test('Containers view: the title stays on the opened container after a refresh moves the selection', async () => {
    const alpha = plainContainer('id-alpha', 'alpha');
    const beta = plainContainer('id-beta', 'beta');
    containersList = [alpha];
    const { getByText, queryByText, rerender } = await setup();

    press('l');
    expect(getByText(STRINGS.logsTitle('alpha'))).toBeTruthy();

    containersList = [beta];
    await act(async () => {
      rerender(<App rows={24} />);
    });

    expect(getByText(STRINGS.logsTitle('alpha'))).toBeTruthy();
    expect(queryByText(STRINGS.logsTitle('beta'))).toBeNull();
    expect(queryByText(STRINGS.logsTitle(undefined))).toBeNull();

    press('', { escape: true });
    expect(queryByText(STRINGS.logsTitle('alpha'))).toBeNull();

    // Reopening now targets the container the selection moved to.
    press('l');
    expect(getByText(STRINGS.logsTitle('beta'))).toBeTruthy();
  });

  test('Projects view: the title stays on the opened service after a refresh replaces it', async () => {
    const api = composeContainer('id-p1-api', 'p1-api-1', 'p1', 'api');
    const db = composeContainer('id-p1-db', 'p1-db-1', 'p1', 'db');
    containersList = [api];
    const { getByText, queryByText, rerender } = await setup();

    press('', { tab: true });
    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('api');

    press('l');
    expect(getByText(STRINGS.logsTitle('p1-api-1'))).toBeTruthy();

    containersList = [db];
    await act(async () => {
      rerender(<App rows={24} />);
    });

    expect(getByText(STRINGS.logsTitle('p1-api-1'))).toBeTruthy();
    expect(queryByText(STRINGS.logsTitle('p1-db-1'))).toBeNull();
    expect(queryByText(STRINGS.logsTitle(undefined))).toBeNull();

    press('', { escape: true });
    expect(queryByText(STRINGS.logsTitle('p1-api-1'))).toBeNull();
  });
});
