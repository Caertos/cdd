/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render, act } from '@testing-library/react';
import { jest } from '@jest/globals';

// Mock ink — the HUD width test drives stdout.columns so it can assert the
// rendered Containers HUD at several terminal widths.
let terminalColumns = 80;
const MockBox = ({ children, ...props }) =>
  React.createElement('div', props, children);
const MockText = ({ children }) => React.createElement('span', null, children);
const MockSpacer = () => React.createElement('div', null);
await jest.unstable_mockModule('ink', () => ({
  Box: MockBox,
  Text: MockText,
  Spacer: MockSpacer,
  useInput: () => {},
  useApp: () => ({ exit: () => {} }),
  useStdout: () => ({
    stdout: {
      columns: terminalColumns,
      rows: 24,
      on: () => {},
      off: () => {},
    },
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

const CONTAINERS = [
  {
    id: 'id-web',
    name: 'web',
    image: 'nginx:latest',
    state: 'running',
    status: 'Up 1 min',
    ports: [],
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

const { default: App } = await import('../src/App.jsx');

/** The HUD renders each shortcut key inside its own [x] span. */
const hudKeyTokens = (container) =>
  Array.from(container.querySelectorAll('span'))
    .map((node) => node.textContent)
    .filter((text) => /^\[[^\]]+\]$/.test(text));

// Containers HUD keys that fit the old 80-column budget before App passed the
// terminal width to KeyHUD: start, stop, restart, search, shell, exit, erase.
const PRE_WIDTH_HUD_KEYS = ['[i]', '[p]', '[r]', '[/]', '[s]', '[q]', '[e]'];

describe('App — HUD width at wider terminals', () => {
  test('100 and 120 columns keep the old HUD keys and show more than 100', async () => {
    terminalColumns = 80;
    const { container, rerender, unmount } = render(<App rows={24} />);
    await act(async () => {});
    const at80 = hudKeyTokens(container);

    terminalColumns = 100;
    rerender(<App rows={24} />);
    await act(async () => {});
    const at100 = hudKeyTokens(container);

    terminalColumns = 120;
    rerender(<App rows={24} />);
    await act(async () => {});
    const at120 = hudKeyTokens(container);

    expect(at80.length).toBeGreaterThan(0);
    expect(at100).toEqual(expect.arrayContaining(at80));
    expect(at120).toEqual(expect.arrayContaining(at100));
    expect(at100).toEqual(expect.arrayContaining(PRE_WIDTH_HUD_KEYS));
    expect(at120).toEqual(expect.arrayContaining(PRE_WIDTH_HUD_KEYS));
    // Reading the terminal width must actually widen the bar beyond 100 cols.
    expect(at120.length).toBeGreaterThan(at100.length);

    unmount();
  });
});
