/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render } from '@testing-library/react';
import { jest } from '@jest/globals';
import { STRINGS } from '../src/helpers/strings.js';
import {
  groupByProject,
  summarizeProject,
  flattenProjectRows,
} from '../src/helpers/projects.js';
import { expectNoControlBytes, hostile } from './support/terminalControls.js';

const mockUseSharedContainerStats = jest.fn();
await jest.unstable_mockModule(
  '../src/hooks/useSharedContainerStats.js',
  () => ({ useSharedContainerStats: mockUseSharedContainerStats })
);

const { ProjectsView } = await import('../src/views/ProjectsView.jsx');

const LABEL_PROJECT = 'com.docker.compose.project';
const LABEL_SERVICE = 'com.docker.compose.service';

const container = ({
  id,
  name,
  service,
  project,
  state = 'running',
  image = 'nginx:1.27-alpine',
}) => ({
  id,
  name,
  image,
  state,
  status: state === 'running' ? 'Up 1 min' : state,
  ports: [],
  labels: project ? { [LABEL_PROJECT]: project, [LABEL_SERVICE]: service } : {},
});

const shopApi = container({
  id: 'shop-api',
  name: 'shop-api-1',
  service: 'api',
  project: 'shop',
  image: 'node:22-alpine',
});
const shopDb = container({
  id: 'shop-db',
  name: 'shop-db-1',
  service: 'db',
  project: 'shop',
  image: 'postgres:17-alpine',
});
const blogWeb = container({
  id: 'blog-web',
  name: 'blog-web-1',
  service: 'web',
  project: 'blog',
  state: 'exited',
});
const looseScratch = container({ id: 'loose-1', name: 'scratch' });

// A project with many services, used by the windowing cases.
const manyServiceContainer = (n) =>
  container({
    id: `s${n}`,
    name: `p1-s${n}-1`,
    service: `s${n}`,
    project: 'p1',
  });

function buildControls({
  containers = [],
  health = new Map(),
  selectedId = null,
  collapsed = new Set(),
  message = '',
  messageColor = 'gray',
  helpContext = 'projects',
  helpBindings = [],
  logs = [],
  logsHead = null,
  logsHighVolume = false,
  logsScrollOffset = 0,
  logsFollowing = true,
  logsPending = 0,
  logsSearch = null,
  logsContainer,
} = {}) {
  const { projects, loose } = groupByProject(containers);
  const summaries = new Map();
  for (const project of projects) {
    summaries.set(project.name, summarizeProject(project, health));
  }
  const rows = flattenProjectRows(projects, loose, collapsed);
  const selectedProjectRow =
    rows.find((row) => row && row.id === selectedId) ?? null;
  const resolvedLogsContainer =
    logsContainer !== undefined
      ? logsContainer
      : selectedProjectRow?.kind === 'service'
        ? selectedProjectRow.container
        : null;
  return {
    projects: {
      projects,
      loose,
      summaries,
      rows,
      collapsed,
      toggle: jest.fn(),
    },
    selectedProjectRow,
    logsContainer: resolvedLogsContainer,
    message,
    messageColor,
    helpContext,
    helpBindings,
    logs,
    logsHead,
    logsHighVolume,
    logsScrollOffset,
    logsFollowing,
    logsPending,
    logsSearch,
    exitLogs: jest.fn(),
  };
}

function viewElement(controls, props = {}) {
  return (
    <ProjectsView
      controls={controls}
      health={props.health ?? new Map()}
      connection={props.connection ?? { isStale: false }}
      availableRows={props.availableRows}
      showHelpPanel={props.showHelpPanel}
      showLogsPanel={props.showLogsPanel}
      helpRows={props.helpRows}
      logLines={props.logLines}
      processRows={props.processRows}
    />
  );
}

function controlsFromProjects({
  projects,
  loose = [],
  selectedId = null,
  ...overrides
}) {
  const summaries = new Map(
    projects.map((project) => [
      project.name,
      summarizeProject(project, new Map()),
    ])
  );
  const rows = flattenProjectRows(projects, loose, new Set());
  return {
    projects: {
      projects,
      loose,
      summaries,
      rows,
      collapsed: new Set(),
      toggle: jest.fn(),
    },
    selectedProjectRow:
      rows.find((row) => row && row.id === selectedId) ?? null,
    message: '',
    messageColor: 'gray',
    helpContext: 'projects',
    helpBindings: [],
    logs: [],
    logsHead: null,
    logsHighVolume: false,
    logsScrollOffset: 0,
    logsFollowing: true,
    logsPending: 0,
    logsSearch: null,
    exitLogs: jest.fn(),
    ...overrides,
  };
}

const diskProjectFixture = ({
  name,
  filename = 'compose.yaml',
  services = [],
  error = null,
}) => ({
  name,
  source: 'disk',
  hasContainers: false,
  identity: 'file',
  file: {
    path: `/srv/${name}/${filename}`,
    dir: `/srv/${name}`,
    filename,
    projectName: name,
    services,
    error,
  },
  services,
  error,
  workingDir: `/srv/${name}`,
  configFiles: [`/srv/${name}/${filename}`],
  environmentFiles: [],
  containers: [],
  realPath: `/srv/${name}/${filename}`,
});

const renderProjects = (controls, props) =>
  render(viewElement(controls, props));

const markedRowText = (getByText) =>
  getByText('➤').closest('div').parentElement.textContent;

describe('ProjectsView', () => {
  beforeEach(() => {
    mockUseSharedContainerStats.mockReset();
    mockUseSharedContainerStats.mockReturnValue({
      stats: new Map(),
      errors: new Map(),
    });
  });

  test('shows projects with summaries and service names instead of container names', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb, blogWeb, looseScratch],
      selectedId: 'project:shop',
    });
    const { getByText, queryByText, container: dom } = renderProjects(controls);

    expect(getByText('shop')).toBeTruthy();
    expect(getByText('blog')).toBeTruthy();
    expect(
      getByText(
        `${STRINGS.projects.states.up} ${STRINGS.projects.summary.up(2, 2)}`
      )
    ).toBeTruthy();
    expect(
      getByText(
        `${STRINGS.projects.states.down} ${STRINGS.projects.summary.down()}`
      )
    ).toBeTruthy();
    expect(getByText('api')).toBeTruthy();
    expect(getByText('db')).toBeTruthy();
    expect(queryByText('shop-db-1')).toBeNull();
    expect(dom.textContent).not.toContain('shop-db-1');
    expect(getByText(`── ${STRINGS.projects.loose} ──────`)).toBeTruthy();
    expect(getByText('scratch')).toBeTruthy();
    expect(markedRowText(getByText)).toContain('shop');
  });

  test('collapsing a project hides its services but keeps the project row', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb, blogWeb],
      selectedId: 'project:shop',
      collapsed: new Set(['shop']),
    });
    const { getByText, queryByText } = renderProjects(controls);

    expect(getByText('shop')).toBeTruthy();
    expect(queryByText('api')).toBeNull();
    expect(queryByText('db')).toBeNull();
    expect(getByText(STRINGS.projects.collapse.collapsed)).toBeTruthy();
    expect(markedRowText(getByText)).toContain('shop');
  });

  test('marks a selected service row', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb, blogWeb],
      selectedId: 'container:shop-db',
    });
    const { getByText } = renderProjects(controls);

    const rowText = markedRowText(getByText);
    expect(rowText).toContain('db');
    expect(rowText).not.toContain('api');
  });

  test('shows the start note and no task numbers', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'project:shop',
    });
    const { getByText, container: dom } = renderProjects(controls);

    expect(getByText(STRINGS.projects.startNote)).toBeTruthy();
    expect(dom.textContent).toContain('YAML');
    expect(dom.textContent).not.toMatch(/TASK-\d+/i);
  });

  test('shows the empty message and the start note when there are no rows', () => {
    const controls = buildControls({ containers: [] });
    const { getByText } = renderProjects(controls);

    expect(getByText(STRINGS.noContainers)).toBeTruthy();
    expect(getByText(STRINGS.projects.startNote)).toBeTruthy();
  });

  test('renders the help panel with the project bindings when asked', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'project:shop',
      helpContext: 'projects',
      helpBindings: [
        {
          id: 'container.start',
          keys: ['i'],
          label: STRINGS.projects.bindings.start.label,
          help: STRINGS.projects.bindings.start.help,
          priority: 90,
        },
        {
          id: 'project.toggle',
          keys: ['enter', 'right'],
          label: STRINGS.projects.bindings.toggle.label,
          help: STRINGS.projects.bindings.toggle.help,
          priority: 70,
        },
      ],
    });
    const { getByText } = renderProjects(controls, {
      showHelpPanel: true,
      helpRows: 12,
    });

    expect(getByText(`Help — ${STRINGS.contextLabels.projects}`)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.start.help)).toBeTruthy();
    expect(getByText(STRINGS.projects.bindings.toggle.help)).toBeTruthy();
  });

  test('renders the logs viewer with the selected service title when logs are open', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'container:shop-db',
      logsContainer: shopDb,
      logs: ['alpha', 'beta'],
      message: 'Logs message',
      messageColor: 'yellow',
    });
    const { getByText, queryByText } = renderProjects(controls, {
      showLogsPanel: true,
      logLines: 10,
    });

    expect(getByText(STRINGS.logsTitle('shop-db-1'))).toBeTruthy();
    expect(getByText('alpha')).toBeTruthy();
    expect(getByText('beta')).toBeTruthy();
    expect(getByText('Logs message')).toBeTruthy();
    expect(queryByText(STRINGS.projects.startNote)).toBeNull();
  });

  test('keeps the opened logs container title even if the selected row points elsewhere', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'container:shop-api',
      logsContainer: shopDb,
      logs: ['alpha'],
    });
    const { getByText, queryByText } = renderProjects(controls, {
      showLogsPanel: true,
      logLines: 10,
    });

    expect(getByText(STRINGS.logsTitle('shop-db-1'))).toBeTruthy();
    expect(queryByText(STRINGS.logsTitle('shop-api-1'))).toBeNull();
    expect(queryByText(STRINGS.logsTitle(undefined))).toBeNull();
  });

  test('windows the rows and reports hidden rows below', () => {
    const containers = [1, 2, 3, 4, 5].map(manyServiceContainer);
    const controls = buildControls({ containers, selectedId: 'project:p1' });
    const { getByText, queryByText } = renderProjects(controls, {
      availableRows: 3,
    });

    expect(getByText('p1')).toBeTruthy();
    expect(getByText('s1')).toBeTruthy();
    expect(getByText('s2')).toBeTruthy();
    expect(queryByText('s3')).toBeNull();
    expect(getByText(STRINGS.listWindow.moreBelow(3))).toBeTruthy();
    expect(queryByText(STRINGS.listWindow.moreAbove(1))).toBeNull();
  });

  test('scrolls to the selected last row and reports rows hidden above', () => {
    const containers = [1, 2, 3, 4, 5].map(manyServiceContainer);
    const controls = buildControls({ containers, selectedId: 'container:s5' });
    const { getByText, queryByText } = renderProjects(controls, {
      availableRows: 3,
    });

    expect(getByText(STRINGS.listWindow.moreAbove(3))).toBeTruthy();
    expect(queryByText(/↓ \d+ more/)).toBeNull();
    expect(queryByText('p1')).toBeNull();
    expect(getByText('s5')).toBeTruthy();
    expect(markedRowText(getByText)).toContain('s5');
  });

  test('polls only the visible service containers', () => {
    const containers = [1, 2, 3, 4, 5].map(manyServiceContainer);
    const controls = buildControls({ containers, selectedId: 'project:p1' });
    renderProjects(controls, { availableRows: 3 });

    const [polled] = mockUseSharedContainerStats.mock.calls.at(-1);
    expect(polled.map((c) => c.id)).toEqual(['s1', 's2']);
  });

  test('passes a stable empty list to the stats hook while the logs panel is open', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'container:shop-db',
      logs: ['alpha'],
    });
    const { rerender } = renderProjects(controls, {
      showLogsPanel: true,
      logLines: 10,
    });
    const [first] = mockUseSharedContainerStats.mock.calls.at(-1);
    expect(first).toEqual([]);

    rerender(viewElement(controls, { showLogsPanel: true, logLines: 10 }));
    const [second] = mockUseSharedContainerStats.mock.calls.at(-1);
    expect(second).toBe(first);
    expect(second).toEqual([]);
  });

  test('sanitises hostile project and service labels', () => {
    const containers = [
      container({
        id: 'bad-1',
        name: hostile('cname'),
        service: hostile('svc'),
        project: hostile('proj'),
      }),
    ];
    const controls = buildControls({ containers });
    const { container: dom } = renderProjects(controls);

    expect(dom.textContent).toContain('proj');
    expect(dom.textContent).toContain('svc');
    expect(dom.textContent).not.toContain('evil.example');
    expectNoControlBytes(dom.textContent);
  });

  test('renders disk projects in this folder with a detail line and unique separator keys', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const blog = diskProjectFixture({
        name: 'blog-nuevo',
        services: ['web', 'db'],
      });
      const broken = diskProjectFixture({
        name: 'roto',
        filename: 'docker-compose.yml',
        error: 'yaml: line 2: mapping values are not allowed',
      });
      const controls = controlsFromProjects({
        projects: [blog, broken],
        loose: [looseScratch],
        selectedId: 'project:blog-nuevo',
      });
      const { getByText, getAllByText, container: dom } = renderProjects(
        controls,
        { availableRows: 20 }
      );

      expect(getByText('blog-nuevo')).toBeTruthy();
      expect(getByText('roto')).toBeTruthy();
      expect(getAllByText(`◇ ${STRINGS.projects.summary.never()}`).length).toBe(
        2
      );
      const servicesDetail = getByText(
        STRINGS.projects.diskDetail.services('compose.yaml', 2)
      );
      expect(servicesDetail).toBeTruthy();
      expect(servicesDetail.textContent).not.toContain('➤');
      expect(
        getByText(
          STRINGS.projects.diskDetail.error(
            'docker-compose.yml',
            'yaml: line 2: mapping values are not allowed'
          )
        )
      ).toBeTruthy();
      expect(getByText(`── ${STRINGS.projects.loose} ──────`)).toBeTruthy();
      expect(getByText(`── ${STRINGS.projects.inThisFolder} ──────`)).toBeTruthy();
      expect(dom.textContent).toContain('scratch');
      expect(dom.textContent).not.toMatch(/TASK-\d+/i);
      const duplicateKeyWarnings = errorSpy.mock.calls.filter((args) =>
        args.some(
          (arg) =>
            typeof arg === 'string' &&
            (arg.includes('same key') || arg.includes('unique "key"'))
        )
      );
      expect(duplicateKeyWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  test('renders a custom-filename disk project detail with its filename and services count', () => {
    const custom = diskProjectFixture({
      name: 'dev-proj',
      filename: 'docker-compose.dev.yml',
      services: ['web', 'extra'],
    });
    custom.identity = 'label';
    custom.file.configFiles = ['/srv/dev-proj/docker-compose.dev.yml'];
    custom.configFiles = ['/srv/dev-proj/docker-compose.dev.yml'];
    const controls = controlsFromProjects({
      projects: [custom],
      selectedId: 'project:dev-proj',
    });
    const { getByText, container: dom } = renderProjects(controls, {
      availableRows: 20,
    });

    expect(getByText('dev-proj')).toBeTruthy();
    expect(
      getByText(
        STRINGS.projects.diskDetail.services('docker-compose.dev.yml', 2)
      )
    ).toBeTruthy();
    expect(dom.textContent).toContain(STRINGS.projects.summary.never());
  });

  test('shows the Compose explanation lines after the start note when needed', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'project:shop',
    });

    const unavailable = renderProjects(
      { ...controls, composeUnavailable: true, projectsNoticeLines: 2 },
      { availableRows: 20 }
    );
    expect(
      unavailable.getByText(STRINGS.projects.compose.unavailable)
    ).toBeTruthy();
    expect(
      unavailable.getByText(STRINGS.projects.compose.unavailableHint)
    ).toBeTruthy();
    expect(unavailable.getByText(STRINGS.projects.startNote)).toBeTruthy();
    unavailable.unmount();

    const fileUnavailable = renderProjects(
      { ...controls, composeUnavailable: false, projectFileUnavailable: true },
      { availableRows: 20 }
    );
    expect(
      fileUnavailable.getByText(STRINGS.projects.compose.fileUnavailable)
    ).toBeTruthy();
    expect(
      fileUnavailable.queryByText(STRINGS.projects.compose.unavailable)
    ).toBeNull();
    fileUnavailable.unmount();

    const plain = renderProjects(controls, { availableRows: 20 });
    expect(
      plain.queryByText(STRINGS.projects.compose.unavailable)
    ).toBeNull();
    expect(
      plain.queryByText(STRINGS.projects.compose.fileUnavailable)
    ).toBeNull();
  });

  test('renders the process panel instead of list, notes, logs, help and message', () => {
    const controls = buildControls({
      containers: [shopApi, shopDb],
      selectedId: 'project:shop',
      message: 'Batch message should be hidden',
      helpBindings: [
        {
          id: 'container.start',
          keys: ['i'],
          label: STRINGS.projects.bindings.start.label,
          help: STRINGS.projects.bindings.start.help,
          priority: 90,
        },
      ],
    });
    const runner = {
      status: 'confirming',
      command: 'docker compose -p shop up -d',
      commands: ['docker compose -p shop up -d'],
      lines: [],
      exitCode: null,
      action: 'up',
      projectName: 'shop',
      cwd: '/srv/shop',
      cancelRequested: false,
      linesDropped: 0,
      currentStepArgs: null,
    };
    const { getByText, queryByText, container: dom } = renderProjects(
      { ...controls, composeRunner: runner, projectsNoticeLines: 1 },
      {
        availableRows: 11,
        processRows: 11,
        showHelpPanel: true,
        showLogsPanel: true,
        logLines: 10,
        helpRows: 12,
      }
    );

    expect(getByText(STRINGS.projects.compose.confirmTitle)).toBeTruthy();
    expect(dom.textContent).toContain('docker compose -p shop up -d');
    expect(dom.textContent).toContain(STRINGS.projects.compose.confirmKeys);
    expect(queryByText(STRINGS.projects.startNote)).toBeNull();
    expect(queryByText(STRINGS.projects.compose.fileUnavailable)).toBeNull();
    expect(queryByText('Batch message should be hidden')).toBeNull();
    expect(queryByText('api')).toBeNull();
    expect(queryByText(/^Help — /)).toBeNull();
  });

  test('uses disk services count for the down confirmation', () => {
    const blog = diskProjectFixture({
      name: 'blog-nuevo',
      services: ['web', 'db'],
    });
    const controls = controlsFromProjects({
      projects: [blog],
      selectedId: 'project:blog-nuevo',
      composeRunner: {
        status: 'confirming',
        command: 'docker compose -f /srv/blog-nuevo/compose.yaml down',
        commands: ['docker compose -f /srv/blog-nuevo/compose.yaml down'],
        lines: [],
        exitCode: null,
        action: 'down',
        projectName: 'blog-nuevo',
        cwd: '/srv/blog-nuevo',
        cancelRequested: false,
        linesDropped: 0,
        currentStepArgs: null,
      },
    });
    const { getByText } = renderProjects(controls, { processRows: 11 });
    expect(getByText(STRINGS.projects.compose.downSummary(2))).toBeTruthy();
    expect(getByText(STRINGS.projects.compose.volumesPreserved)).toBeTruthy();
  });

  test.each([
    ['running', 'up', 'running line', null],
    ['done', 'up', 'finished line', 0],
    ['failed', 'rebuild', 'error line', 1],
    ['cancelled', 'up', '', null],
  ])(
    'renders the process panel on status %s and hides the list',
    (status, action, line, exitCode) => {
      const controls = buildControls({
        containers: [shopApi, shopDb],
        selectedId: 'project:shop',
        message: 'should stay hidden',
      });
      const runner = {
        status,
        command: 'docker compose up -d',
        commands: ['docker compose up -d'],
        lines: line ? [line] : [],
        exitCode,
        action,
        projectName: 'shop',
        cwd: '/srv/shop',
        cancelRequested: status === 'cancelled',
        linesDropped: 0,
        currentStepArgs:
          status === 'running' && action === 'rebuild'
            ? ['up', '-d', '--force-recreate']
            : null,
      };
      const { queryByText, container: dom } = renderProjects(
        { ...controls, composeRunner: runner },
        { processRows: 11 }
      );
      expect(queryByText(STRINGS.projects.startNote)).toBeNull();
      expect(queryByText('should stay hidden')).toBeNull();
      expect(queryByText('api')).toBeNull();
      if (line) expect(dom.textContent).toContain(line);
      if (status === 'done') {
        expect(dom.textContent).toContain(STRINGS.projects.compose.done(0));
      } else if (status === 'failed') {
        expect(dom.textContent).toContain(STRINGS.projects.compose.failed(1));
      } else if (status === 'cancelled') {
        expect(dom.textContent).toContain(STRINGS.projects.compose.cancelled);
      } else if (action === 'rebuild') {
        expect(dom.textContent).toContain(
          STRINGS.projects.compose.panelTitle(
            'docker compose up -d --force-recreate',
            'shop'
          )
        );
      } else {
        expect(dom.textContent).toContain(
          STRINGS.projects.compose.panelTitle('docker compose up -d', 'shop')
        );
      }
    }
  );
});
