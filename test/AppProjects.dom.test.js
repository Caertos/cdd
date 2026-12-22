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

const composeContainer = (id, name, project, service, state = 'running') => ({
  id,
  name,
  image: 'nginx:1.27-alpine',
  state,
  status: state === 'running' ? 'Up 1 min' : state,
  ports: [],
  labels: { [LABEL_PROJECT]: project, [LABEL_SERVICE]: service },
});

// Three Compose projects plus one loose container.
const CONTAINERS = [
  composeContainer('blog-cache', 'blog-cache-1', 'blog', 'cache'),
  composeContainer('mi-api-api', 'mi-api-api-1', 'mi-api', 'api'),
  composeContainer('mi-api-db', 'mi-api-db-1', 'mi-api', 'db'),
  composeContainer('tienda-web-api', 'tienda-web-api-1', 'tienda-web', 'api'),
  composeContainer(
    'tienda-web-db',
    'tienda-web-db-1',
    'tienda-web',
    'db',
    'exited'
  ),
  {
    id: 'loose-nginx',
    name: 'pruebas-nginx',
    image: 'nginx:1.27-alpine',
    state: 'running',
    status: 'Up 1 min',
    ports: [],
    labels: {},
  },
];

const connection = {
  status: 'ok',
  error: null,
  isStale: false,
  nextRetryIn: 0,
  retry: jest.fn(),
};

await jest.unstable_mockModule('../src/hooks/useContainers.js', () => ({
  useContainers: () => ({ containers: CONTAINERS, connection }),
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

const setup = async (rows = 24) => {
  const utils = render(<App rows={rows} />);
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
});

describe('App — the Projects view (TASK-13)', () => {
  test('groups containers under their projects and shows the project count', async () => {
    const {
      getByText,
      getAllByText,
      queryByText,
      container: dom,
    } = await setup();

    press('', { tab: true });

    expect(getByText(STRINGS.projectFound(3))).toBeTruthy();
    expect(queryByText(STRINGS.sortMode.state)).toBeNull();
    expect(getByText('blog')).toBeTruthy();
    expect(getByText('mi-api')).toBeTruthy();
    expect(getByText('tienda-web')).toBeTruthy();
    expect(getAllByText('api')).toHaveLength(2);
    expect(getAllByText('db')).toHaveLength(2);
    expect(getByText('cache')).toBeTruthy();
    expect(queryByText('mi-api-db-1')).toBeNull();
    expect(dom.textContent).not.toContain('mi-api-db-1');
    expect(dom.textContent).not.toContain('tienda-web-db-1');
    expect(
      getByText(
        `${STRINGS.projects.states.up} ${STRINGS.projects.summary.up(2, 2)}`
      )
    ).toBeTruthy();
    expect(
      getByText(
        `${STRINGS.projects.states.up} ${STRINGS.projects.summary.up(1, 1)}`
      )
    ).toBeTruthy();
    expect(
      getByText(
        `${STRINGS.projects.states.partial} ${STRINGS.projects.summary.partial(1, 2)}`
      )
    ).toBeTruthy();
    expect(getByText(`── ${STRINGS.projects.loose} ──────`)).toBeTruthy();
    expect(getByText('pruebas-nginx')).toBeTruthy();
    expect(getByText(STRINGS.projects.startNote)).toBeTruthy();
    expect(dom.textContent).not.toMatch(/TASK-\d+/i);
  });

  test('Enter folds the selected project and Right unfolds it, keeping the header selected', async () => {
    const { getByText, queryByText } = await setup();

    press('', { tab: true });
    expect(getByText('cache')).toBeTruthy();
    expect(markedRowText(getByText)).toContain('blog');
    expect(markedRowText(getByText)).toContain(
      STRINGS.projects.collapse.expanded
    );

    press('\r');
    expect(queryByText('cache')).toBeNull();
    expect(markedRowText(getByText)).toContain('blog');
    expect(markedRowText(getByText)).toContain(
      STRINGS.projects.collapse.collapsed
    );

    press('', { rightArrow: true });
    expect(getByText('cache')).toBeTruthy();
    expect(markedRowText(getByText)).toContain('blog');
    expect(markedRowText(getByText)).toContain(
      STRINGS.projects.collapse.expanded
    );
  });

  test('arrows move through project headers and services as one list, skipping the separator', async () => {
    const { getByText } = await setup();

    press('', { tab: true });
    expect(markedRowText(getByText)).toContain('blog');

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('cache');

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('mi-api');
    expect(markedRowText(getByText)).toContain(
      STRINGS.projects.summary.up(2, 2)
    );

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('api');
    expect(markedRowText(getByText)).not.toContain('mi-api');

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('db');
    expect(markedRowText(getByText)).not.toContain('api');

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('tienda-web');
    expect(markedRowText(getByText)).toContain(
      STRINGS.projects.summary.partial(1, 2)
    );

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('api');
    expect(markedRowText(getByText)).not.toContain('tienda-web');

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('db');
    expect(markedRowText(getByText)).not.toContain('api');

    // The loose separator has no id and is skipped.
    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('pruebas-nginx');
    expect(markedRowText(getByText)).not.toContain('──');
  });

  test('the HUD and help panel show the Projects bindings', async () => {
    const { getByText, queryByText } = await setup(80);

    press('', { tab: true });

    expect(getByText(STRINGS.projects.bindings.start.label)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.stop.label)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.restart.label)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.toggle.label)).toBeTruthy();

    press('?');
    expect(getByText(`Help — ${STRINGS.contextLabels.projects}`)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.toggle.help)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.start.help)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.stop.help)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.restart.help)).toBeTruthy();
    expect(queryByText('Start the selected container')).toBeNull();

    // Close help, move to a service row: the logs binding appears there.
    press('?');
    press('', { downArrow: true });
    expect(getByText(STRINGS.projects.bindings.logs.label)).toBeTruthy();
    expect(queryByText(STRINGS.projects.bindings.toggle.label)).toBeNull();

    press('?');
    expect(getByText(STRINGS.projects.bindings.logs.help)).toBeTruthy();
  });

  test('1 returns to Containers keeping the containers list and its selection', async () => {
    const { getByText, queryByText } = await setup();

    press('', { downArrow: true });
    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('mi-api-db-1');

    press('', { tab: true });
    expect(getByText(STRINGS.projects.startNote)).toBeTruthy();
    expect(getByText(STRINGS.projectFound(3))).toBeTruthy();

    press('1');
    expect(getByText(STRINGS.containerFound(6))).toBeTruthy();
    expect(getByText(STRINGS.sortMode.state)).toBeTruthy();
    expect(markedRowText(getByText)).toContain('mi-api-db-1');
    expect(queryByText(STRINGS.projects.startNote)).toBeNull();

    press('', { downArrow: true });
    expect(markedRowText(getByText)).toContain('pruebas-nginx');
  });
});
