/**
 * Layout tests for the Projects batch failure message against REAL Ink (Yoga)
 * at 80 columns: the jsdom unit suite mocks `ink` and cannot observe wrapping.
 * No Docker: every hook and service that could touch the daemon is mocked.
 */
import { jest } from '@jest/globals';
import React from 'react';
import { renderApp, stripAnsi, KEY } from './support/ink.js';
import { STRINGS } from '../../src/helpers/strings.js';

const LABEL_PROJECT = 'com.docker.compose.project';
const LABEL_SERVICE = 'com.docker.compose.service';

const SERVICES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const LONG_NAMES = SERVICES.map((service) => `p1-${service}-1`);

const containers = SERVICES.map((service) => ({
  id: `p1-${service}`,
  name: `p1-${service}-1`,
  image: 'nginx:1.27-alpine',
  state: 'exited',
  status: 'Exited (0)',
  ports: [],
  labels: { [LABEL_PROJECT]: 'p1', [LABEL_SERVICE]: service },
}));

const connection = {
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
    startContainer: jest
      .fn()
      .mockRejectedValue(new Error('port is already allocated')),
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

const EXPECTED_MESSAGE =
  'Started 0 of 8. Failed: a (port is already allocated), b, c, +5 more.';
// At 80 columns the start note is truncated on its single line, so only its
// visible prefix can be asserted.
const START_NOTE_PREFIX = 'Starting containers only starts them';

describe('Projects batch message layout (real Ink, 80 columns, no Docker)', () => {
  let ui = null;

  afterEach(() => {
    if (ui) ui.unmount();
    ui = null;
  });

  test.each([15, 24])(
    'rows=%i keeps the frame, header, reason and +5 more visible at 80 columns',
    async (rows) => {
      ui = renderApp(<App rows={rows} />, { columns: 80 });

      await ui.waitForText(STRINGS.containerFound(8));
      await ui.press(KEY.tab);
      await ui.waitForText('p1');
      await ui.waitForText(START_NOTE_PREFIX);
      await ui.press('i');
      await ui.waitForText('+5 more', { timeout: 8000 });

      const frame = stripAnsi(ui.lastFrame()).replace(/\n+$/, '');
      const lines = frame.split('\n');

      expect(lines.length).toBeLessThanOrEqual(rows);
      expect(frame).toContain('CDD');
      expect(frame).toContain('CLI Docker Dashboard');
      expect(frame).toContain(START_NOTE_PREFIX);
      expect(frame).toContain('port is already allocated');
      expect(frame).toContain('+5 more');

      const messageLines = lines.filter((line) =>
        line.includes('Started 0 of 8')
      );
      expect(messageLines).toHaveLength(1);
      expect(messageLines[0]).toContain(EXPECTED_MESSAGE);

      for (const name of LONG_NAMES) {
        expect(frame).not.toContain(name);
      }
      expect(frame).not.toMatch(/TASK-\d+/i);
    }
  );
});
