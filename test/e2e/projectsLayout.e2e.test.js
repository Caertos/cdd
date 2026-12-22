/**
 * Layout tests for the Projects view against REAL Ink (Yoga): the jsdom unit
 * suite mocks `ink` and cannot observe line breaks. No Docker: every hook that
 * could touch the daemon or start an interval is mocked.
 */
import { jest } from '@jest/globals';
import React from 'react';
import { renderApp, stripAnsi, KEY } from './support/ink.js';
import { installFakeDocker } from './support/fakeDocker.js';
import { STRINGS } from '../../src/helpers/strings.js';

const LABEL_PROJECT = 'com.docker.compose.project';
const LABEL_SERVICE = 'com.docker.compose.service';

// Explicit availability keeps the Projects layout deterministic: with Compose
// available the fixture's label projects (no compose files) show the
// "Compose file not accessible" notice on project headers, so the row budget
// does not depend on whether the host has docker compose installed.
const FAKE_COMPOSE_SCRIPT = `
const args = process.argv.slice(2);
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
  process.exit(0);
}
if (args.includes('config')) {
  process.stdout.write(JSON.stringify({ name: 'layout', services: {} }) + '\\n');
  process.exit(0);
}
process.exit(1);
`;

const PROJECT_COUNT = 12;
const containers = [];
const health = new Map();

for (let p = 1; p <= PROJECT_COUNT; p += 1) {
  const project = `proj-${String(p).padStart(2, '0')}`;
  for (const service of ['api', 'db']) {
    const id = `${project}-${service}`;
    containers.push({
      id,
      name: `${project}-${service}-1`,
      image: service === 'api' ? 'node:22-alpine' : 'postgres:17-alpine',
      state: 'running',
      status: 'Up 1 min',
      ports: [],
      labels: { [LABEL_PROJECT]: project, [LABEL_SERVICE]: service },
    });
    health.set(id, {
      code: 'running',
      level: 'ok',
      headline: STRINGS.health.running,
      facts: {},
    });
  }
}

containers.push({
  id: 'loose-nginx',
  name: 'pruebas-nginx',
  image: 'nginx:1.27-alpine',
  state: 'running',
  status: 'Up 1 min',
  ports: [],
  labels: {},
});
health.set('loose-nginx', {
  code: 'running',
  level: 'ok',
  headline: STRINGS.health.running,
  facts: {},
});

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
  useContainerHealth: () => ({ health, details: new Map() }),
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

const { default: App } = await import('../../src/App.jsx');

const frameLines = (ui) =>
  stripAnsi(ui.lastFrame()).replace(/\n+$/, '').split('\n');

describe('Projects view layout (real Ink, no Docker)', () => {
  let ui = null;
  let fakeDocker = null;

  beforeAll(() => {
    fakeDocker = installFakeDocker(FAKE_COMPOSE_SCRIPT);
  });

  afterAll(() => {
    fakeDocker?.cleanup();
    fakeDocker = null;
  });

  afterEach(() => {
    if (ui) ui.unmount();
    ui = null;
  });

  test.each([
    [15, 11, 23],
    [24, 5, 23],
  ])(
    'rows=%i fits the frame and keeps the selection visible after scrolling',
    async (rows, expectedAbove, expectedBelow) => {
      ui = renderApp(<App rows={rows} />);

      await ui.waitForText(STRINGS.containerFound(25));
      await ui.press(KEY.tab);
      await ui.waitForText('proj-01');
      await ui.waitForText(STRINGS.projects.startNote);
      // Wait for the async Compose probe before scrolling so the row budget
      // below is settled from the first keypress.
      await ui.waitForText(STRINGS.projects.compose.fileUnavailable);

      let frame = stripAnsi(ui.lastFrame()).replace(/\n+$/, '');
      expect(frame).toContain(STRINGS.projectFound(PROJECT_COUNT));
      expect(frame).toContain(STRINGS.projects.compose.fileUnavailable);
      expect(frame.split('\n').length).toBeLessThanOrEqual(rows);
      expect(frame).not.toMatch(/TASK-\d+/i);

      // Walk far enough to push the first window completely off screen.
      for (let i = 0; i < 14; i += 1) {
        await ui.press(KEY.down);
      }

      await ui.waitFor(
        (f) =>
          f.includes(STRINGS.listWindow.moreAbove(expectedAbove)) &&
          f.includes(STRINGS.listWindow.moreBelow(expectedBelow)) &&
          f
            .split('\n')
            .some((line) => line.includes('➤') && line.includes('db')),
        { label: 'the scrolled window with the selected row visible' }
      );

      frame = stripAnsi(ui.lastFrame()).replace(/\n+$/, '');
      const lines = frame.split('\n');
      expect(lines.length).toBeLessThanOrEqual(rows);

      const selected = lines.find((line) => line.includes('➤'));
      expect(selected).toBeDefined();
      expect(selected).toContain('db');
      expect(frame).toContain('proj-05');
      expect(frame).toContain(STRINGS.projects.startNote);
    }
  );
});
