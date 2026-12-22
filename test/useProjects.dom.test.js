/**
 * @jest-environment jsdom
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useProjects } from '../src/hooks/useProjects.js';
import { STRINGS } from '../src/helpers/strings.js';
import { resetComposeAvailabilityCache, planComposeAction } from '../src/helpers/composeService.js';
import { createFakeDockerEnv } from './support/fakeDocker.js';

const cleanups = [];

afterEach(() => {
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdd-use-projects-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}

function setupFakeDocker() {
  const bin = createFakeDockerEnv();
  cleanups.push(() => bin.cleanup());
  const logPath = path.join(bin.dir, 'calls.jsonl');
  const mapPath = path.join(bin.dir, 'map.json');
  fs.writeFileSync(mapPath, '{}');
  bin.write(
    'docker',
    `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
if (args[0] === 'compose' && args[1] === 'version') {
  process.stdout.write('2.29.1\\n');
  process.exit(0);
}
const fIndex = args.indexOf('-f');
const file = fIndex >= 0 ? args[fIndex + 1] : '';
let map = {};
try {
  map = JSON.parse(fs.readFileSync(${JSON.stringify(mapPath)}, 'utf8'));
} catch {
  // Empty map fallback.
}
const entry = map[file];
if (!entry) {
  process.stderr.write('unexpected compose file: ' + file + '\\n');
  process.exit(1);
}
if (entry.error) {
  process.stderr.write(entry.error + '\\n');
  process.exit(1);
}
const services = Array.isArray(entry.services) ? entry.services : [];
if (args.includes('--format') && args.includes('json')) {
  const payload = {};
  if (typeof entry.projectName === 'string' && entry.projectName.length > 0) {
    payload.name = entry.projectName;
  }
  payload.services = {};
  for (const service of services) payload.services[service] = {};
  process.stdout.write(JSON.stringify(payload));
  process.exit(0);
}
process.stdout.write(services.join('\\n') + (services.length > 0 ? '\\n' : ''));
`
  );
  const restore = bin.install();
  cleanups.push(restore);
  const readMap = () => JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  return {
    setCompose(file, entry) {
      const current = readMap();
      current[file] = entry;
      fs.writeFileSync(mapPath, JSON.stringify(current));
    },
    calls() {
      if (!fs.existsSync(logPath)) return [];
      return fs
        .readFileSync(logPath, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
  };
}

function writeCompose(
  dir,
  { filename = 'compose.yaml', name = 'demo', content } = {}
) {
  const file = path.join(dir, filename);
  fs.writeFileSync(
    file,
    content ?? `name: ${name}\nservices:\n  web:\n    image: nginx\n`
  );
  return file;
}

const LABEL = {
  project: 'com.docker.compose.project',
  service: 'com.docker.compose.service',
  workingDir: 'com.docker.compose.project.working_dir',
  configFiles: 'com.docker.compose.project.config_files',
  environmentFile: 'com.docker.compose.project.environment_file',
};

const composeLabels = (project, service) => ({
  [LABEL.project]: project,
  [LABEL.service]: service,
});

const makeContainer = (id, name, state, project, service, extra = {}) => ({
  id,
  name,
  state,
  labels: project ? { ...composeLabels(project, service), ...extra } : {},
});

const makeVerdict = (code, level = 'ok') => ({
  code,
  level,
  headline: code,
  facts: {},
});

const shopApi = makeContainer(
  'shop-api',
  'shop-api-1',
  'running',
  'shop',
  'api'
);
const shopDb = makeContainer('shop-db', 'shop-db-1', 'running', 'shop', 'db');
const blogWeb = makeContainer(
  'blog-web',
  'blog-web-1',
  'exited',
  'blog',
  'web'
);
const storeCache = makeContainer(
  'store-cache',
  'store-cache-1',
  'running',
  'store',
  'cache'
);
const storeWorker = makeContainer(
  'store-worker',
  'store-worker-1',
  'exited',
  'store',
  'worker'
);
const looseOne = makeContainer('loose-1', 'scratch-1', 'running');

const BASE_HEALTH = new Map([
  ['shop-api', makeVerdict('running', 'ok')],
  ['shop-db', makeVerdict('running', 'ok')],
  ['blog-web', makeVerdict('stopped', 'idle')],
  ['loose-1', makeVerdict('running', 'ok')],
]);

const BASE_CONTAINERS = [shopApi, shopDb, blogWeb, looseOne];

const renderProjects = (initialProps) =>
  renderHook(
    (props) => useProjects(props.containers, props.health, props.options),
    { initialProps }
  );

const rowIds = (rows) => rows.map((row) => row.id);

describe('useProjects', () => {
  test('derives projects, loose containers, summaries and rows', () => {
    const health = new Map([
      ...BASE_HEALTH,
      ['store-cache', makeVerdict('running', 'ok')],
      ['store-worker', makeVerdict('crashed', 'fail')],
    ]);
    const containers = [...BASE_CONTAINERS, storeCache, storeWorker];

    const { result } = renderProjects({ containers, health });

    expect(Object.keys(result.current).sort()).toEqual(
      [
        'collapsed',
        'discovering',
        'diskProjects',
        'loose',
        'projects',
        'refreshDiskProjects',
        'rows',
        'summaries',
        'toggle',
      ].sort()
    );
    expect(result.current.projects.map((project) => project.name)).toEqual([
      'blog',
      'shop',
      'store',
    ]);
    expect(result.current.loose).toEqual([looseOne]);

    expect(result.current.summaries).toBeInstanceOf(Map);
    expect(result.current.summaries.size).toBe(3);
    expect(result.current.summaries.get('shop')).toMatchObject({
      state: 'up',
      running: 2,
      total: 2,
      failingServices: [],
      headline: STRINGS.projects.summary.up(2, 2),
    });
    expect(result.current.summaries.get('blog')).toMatchObject({
      state: 'down',
      running: 0,
      total: 1,
      failingServices: [],
      headline: STRINGS.projects.summary.down(),
    });
    expect(result.current.summaries.get('store')).toMatchObject({
      state: 'failing',
      running: 1,
      total: 2,
      failingServices: ['worker'],
      headline: STRINGS.projects.summary.failing(1, 2, 'worker'),
    });

    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
      'project:shop',
      'container:shop-api',
      'container:shop-db',
      'project:store',
      'container:store-cache',
      'container:store-worker',
      null,
      'container:loose-1',
    ]);
  });

  test('toggle collapses and expands without mutating the previous Set', () => {
    const { result } = renderProjects({
      containers: BASE_CONTAINERS,
      health: BASE_HEALTH,
    });

    const initial = result.current.collapsed;
    expect(initial).toBeInstanceOf(Set);
    expect(initial.size).toBe(0);

    act(() => {
      result.current.toggle('shop');
    });

    const collapsed = result.current.collapsed;
    expect(collapsed).toBeInstanceOf(Set);
    expect(collapsed).not.toBe(initial);
    expect(collapsed.has('shop')).toBe(true);
    expect(initial.has('shop')).toBe(false);
    expect(initial.size).toBe(0);
    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
      'project:shop',
      null,
      'container:loose-1',
    ]);

    act(() => {
      result.current.toggle('shop');
    });

    expect(result.current.collapsed).not.toBe(collapsed);
    expect(result.current.collapsed.has('shop')).toBe(false);
    expect(collapsed.has('shop')).toBe(true);
    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
      'project:shop',
      'container:shop-api',
      'container:shop-db',
      null,
      'container:loose-1',
    ]);
  });

  test('preserves collapse state across refreshes and disappearing containers', () => {
    const { result, rerender } = renderProjects({
      containers: BASE_CONTAINERS,
      health: BASE_HEALTH,
    });

    act(() => {
      result.current.toggle('shop');
    });
    expect(result.current.collapsed.has('shop')).toBe(true);

    const refreshed = BASE_CONTAINERS.map((container) => ({
      ...container,
      labels: { ...container.labels },
    }));
    act(() => {
      rerender({ containers: refreshed, health: BASE_HEALTH });
    });

    expect(result.current.collapsed.has('shop')).toBe(true);
    expect(rowIds(result.current.rows)).not.toContain('container:shop-api');

    const withoutDb = refreshed.filter(
      (container) => container.id !== 'shop-db'
    );
    act(() => {
      rerender({ containers: withoutDb, health: BASE_HEALTH });
    });

    expect(result.current.collapsed.has('shop')).toBe(true);
    expect(result.current.summaries.get('shop')).toMatchObject({
      state: 'up',
      running: 1,
      total: 1,
    });
    expect(rowIds(result.current.rows)).not.toContain('container:shop-api');

    act(() => {
      rerender({ containers: [blogWeb], health: BASE_HEALTH });
    });

    expect(result.current.collapsed.has('shop')).toBe(true);
    expect(result.current.projects.map((project) => project.name)).toEqual([
      'blog',
    ]);
    expect(result.current.summaries.has('shop')).toBe(false);
    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
    ]);

    const shopAgain = [
      makeContainer('shop-api', 'shop-api-1', 'running', 'shop', 'api'),
      makeContainer('shop-db', 'shop-db-1', 'running', 'shop', 'db'),
      blogWeb,
    ];
    act(() => {
      rerender({ containers: shopAgain, health: BASE_HEALTH });
    });

    expect(result.current.collapsed.has('shop')).toBe(true);
    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
      'project:shop',
    ]);
  });

  test('updates when a project disappears while another remains', () => {
    const { result, rerender } = renderProjects({
      containers: BASE_CONTAINERS,
      health: BASE_HEALTH,
    });

    act(() => {
      result.current.toggle('shop');
    });

    act(() => {
      rerender({ containers: [blogWeb], health: BASE_HEALTH });
    });

    expect(result.current.projects.map((project) => project.name)).toEqual([
      'blog',
    ]);
    expect(result.current.summaries.size).toBe(1);
    expect(result.current.summaries.has('shop')).toBe(false);
    expect(result.current.summaries.has('blog')).toBe(true);
    expect(result.current.summaries.get('blog').state).toBe('down');
    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
    ]);
    expect(result.current.collapsed.has('shop')).toBe(true);

    act(() => {
      result.current.toggle('blog');
    });
    expect(rowIds(result.current.rows)).toEqual(['project:blog']);

    act(() => {
      result.current.toggle('ghost');
    });
    expect(result.current.collapsed.has('ghost')).toBe(true);
    expect(rowIds(result.current.rows)).toEqual(['project:blog']);

    act(() => {
      result.current.toggle('blog');
    });
    expect(rowIds(result.current.rows)).toEqual([
      'project:blog',
      'container:blog-web',
    ]);
  });

  test('handles __proto__ and constructor project names safely', () => {
    const protoApi = makeContainer(
      'proto-api',
      'proto-1',
      'running',
      '__proto__',
      'api'
    );
    const ctorApi = makeContainer(
      'ctor-api',
      'ctor-1',
      'running',
      'constructor',
      'api'
    );
    const health = new Map([
      ['proto-api', makeVerdict('running', 'ok')],
      ['ctor-api', makeVerdict('running', 'ok')],
    ]);

    const { result } = renderProjects({
      containers: [ctorApi, protoApi],
      health,
    });

    expect(result.current.projects.map((project) => project.name)).toEqual([
      '__proto__',
      'constructor',
    ]);
    expect(result.current.summaries).toBeInstanceOf(Map);
    expect(result.current.summaries.size).toBe(2);
    expect(result.current.summaries.get('__proto__')).toMatchObject({
      state: 'up',
      running: 1,
      total: 1,
    });
    expect(result.current.summaries.get('constructor')).toMatchObject({
      state: 'up',
      running: 1,
      total: 1,
    });
    expect(rowIds(result.current.rows)).toEqual([
      'project:__proto__',
      'container:proto-api',
      'project:constructor',
      'container:ctor-api',
    ]);

    act(() => {
      result.current.toggle('__proto__');
    });
    expect(result.current.collapsed).toBeInstanceOf(Set);
    expect(result.current.collapsed.has('__proto__')).toBe(true);
    expect(result.current.collapsed.has('constructor')).toBe(false);
    expect(rowIds(result.current.rows)).toEqual([
      'project:__proto__',
      'project:constructor',
      'container:ctor-api',
    ]);

    act(() => {
      result.current.toggle('constructor');
    });
    expect(result.current.collapsed.has('constructor')).toBe(true);
    expect(rowIds(result.current.rows)).toEqual([
      'project:__proto__',
      'project:constructor',
    ]);

    act(() => {
      result.current.toggle('__proto__');
    });
    expect(result.current.collapsed.has('__proto__')).toBe(false);
    expect(rowIds(result.current.rows)).toEqual([
      'project:__proto__',
      'container:proto-api',
      'project:constructor',
    ]);
  });

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['string', 'not-an-array'],
    ['object', { id: 'not-an-array' }],
    ['empty array', []],
  ])('handles %s containers without crashing', (_label, containers) => {
    const { result } = renderProjects({ containers, health: BASE_HEALTH });

    expect(result.current.projects).toEqual([]);
    expect(result.current.loose).toEqual([]);
    expect(result.current.rows).toEqual([]);
    expect(result.current.summaries).toBeInstanceOf(Map);
    expect(result.current.summaries.size).toBe(0);
    expect(result.current.collapsed).toBeInstanceOf(Set);
    expect(result.current.collapsed.size).toBe(0);

    act(() => {
      result.current.toggle('ghost');
    });
    expect(result.current.collapsed.has('ghost')).toBe(true);
    expect(result.current.rows).toEqual([]);
  });

  test('handles missing and non-Map health without crashing', () => {
    const { result, rerender } = renderProjects({
      containers: [shopApi, shopDb],
      health: undefined,
    });

    expect(result.current.summaries.get('shop')).toMatchObject({
      state: 'up',
      running: 2,
      total: 2,
      headline: STRINGS.projects.summary.up(2, 2),
    });

    act(() => {
      rerender({ containers: [shopApi, shopDb], health: null });
    });
    expect(result.current.summaries.get('shop').state).toBe('up');

    act(() => {
      rerender({ containers: [shopApi, shopDb], health: {} });
    });
    expect(result.current.summaries.get('shop').state).toBe('up');

    act(() => {
      rerender({
        containers: [shopApi, shopDb],
        health: new Map([
          ['shop-api', makeVerdict('running', 'ok')],
          ['shop-db', makeVerdict('crashed', 'fail')],
        ]),
      });
    });
    expect(result.current.summaries.get('shop')).toMatchObject({
      state: 'failing',
      running: 2,
      total: 2,
      failingServices: ['db'],
      headline: STRINGS.projects.summary.failing(2, 2, 'db'),
    });
  });
});

describe('useProjects disk discovery', () => {
  test('discovers disk projects on entering the view and returns never summaries and detail rows', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'newproj' });
    fake.setCompose(file, { services: ['web', 'db'] });

    const { result } = renderProjects({
      containers: [shopApi],
      health: BASE_HEALTH,
      options: { active: true, cwd: dir },
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
      expect(result.current.discovering).toBe(false);
    });

    expect(result.current.projects.map((project) => project.name)).toEqual([
      'shop',
      'newproj',
    ]);
    expect(result.current.diskProjects[0]).toMatchObject({
      name: 'newproj',
      source: 'disk',
      hasContainers: false,
      services: ['web', 'db'],
      error: null,
      workingDir: dir,
      configFiles: [file],
    });
    expect(result.current.summaries.get('newproj')).toMatchObject({
      state: 'never',
      running: 0,
      total: 0,
      failingServices: [],
      headline: STRINGS.projects.summary.never(),
    });
    expect(result.current.rows.map((row) => row.kind)).toEqual([
      'project',
      'service',
      'separator',
      'project',
      'project-detail',
    ]);
    const diskSeparator = result.current.rows[2];
    expect(diskSeparator).toEqual({
      kind: 'separator',
      id: null,
      label: STRINGS.projects.inThisFolder,
    });
    expect(result.current.rows[3].id).toBe('project:newproj');
    expect(result.current.rows[4]).toEqual({
      kind: 'project-detail',
      id: null,
      project: result.current.diskProjects[0],
    });
  });

  test('refreshDiskProjects rescans the cwd on demand', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const { result } = renderProjects({
      containers: [],
      health: new Map(),
      options: { active: true, cwd: dir },
    });

    await waitFor(() => {
      expect(result.current.discovering).toBe(false);
    });
    expect(result.current.diskProjects).toEqual([]);

    const file = writeCompose(dir, { name: 'fresh' });
    fake.setCompose(file, { services: ['api'] });

    await act(async () => {
      await result.current.refreshDiskProjects();
    });

    expect(result.current.diskProjects).toHaveLength(1);
    expect(result.current.diskProjects[0].name).toBe('fresh');
    expect(result.current.projects.map((project) => project.name)).toEqual([
      'fresh',
    ]);
    expect(result.current.summaries.get('fresh')).toMatchObject({
      state: 'never',
      headline: STRINGS.projects.summary.never(),
    });
  });

  test('does not scan disk again when containers change while active', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'steady' });
    fake.setCompose(file, { services: ['web'] });
    const options = { active: true, cwd: dir };

    const { result, rerender } = renderProjects({
      containers: [shopApi],
      health: BASE_HEALTH,
      options,
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
      expect(result.current.discovering).toBe(false);
    });
    const initialConfigCalls = fake
      .calls()
      .filter((call) => call.args.includes('config')).length;
    expect(initialConfigCalls).toBe(1);

    act(() => {
      rerender({
        containers: [shopApi, blogWeb],
        health: BASE_HEALTH,
        options,
      });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(
      fake.calls().filter((call) => call.args.includes('config')).length
    ).toBe(initialConfigCalls);
    expect(result.current.diskProjects).toHaveLength(1);
  });

  test('does not scan while inactive and scans when becoming active', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'lazy' });
    fake.setCompose(file, { services: ['web'] });

    const { result, rerender } = renderProjects({
      containers: [],
      health: new Map(),
      options: { active: false, cwd: dir },
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(result.current.diskProjects).toEqual([]);
    expect(result.current.discovering).toBe(false);
    expect(
      fake.calls().filter((call) => call.args.includes('config'))
    ).toHaveLength(0);

    act(() => {
      rerender({
        containers: [],
        health: new Map(),
        options: { active: true, cwd: dir },
      });
    });
    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
    });
    expect(result.current.diskProjects[0].name).toBe('lazy');
    expect(
      fake.calls().filter((call) => call.args.includes('config')).length
    ).toBeGreaterThanOrEqual(1);
  });

  test('filters a previously discovered disk project once labels create the same project', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'shop' });
    fake.setCompose(file, { services: ['web'] });
    const options = { active: true, cwd: dir };

    const { result, rerender } = renderProjects({
      containers: [],
      health: new Map(),
      options,
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
      expect(result.current.diskProjects[0].name).toBe('shop');
    });
    expect(result.current.projects.map((project) => project.name)).toEqual([
      'shop',
    ]);
    expect(result.current.projects[0].source).toBe('disk');

    act(() => {
      rerender({
        containers: [shopApi, shopDb],
        health: BASE_HEALTH,
        options,
      });
    });

    expect(result.current.projects.map((project) => project.name)).toEqual([
      'shop',
    ]);
    expect(result.current.projects[0].source).not.toBe('disk');
    expect(result.current.summaries.get('shop')).toMatchObject({
      state: 'up',
      running: 2,
      total: 2,
    });
    expect(result.current.rows.map((row) => row.kind)).not.toContain(
      'project-detail'
    );
    expect(
      result.current.rows.some(
        (row) =>
          row.kind === 'separator' &&
          row.label === STRINGS.projects.inThisFolder
      )
    ).toBe(false);
  });

  test('keeps a broken compose project with its error', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'broken' });
    fake.setCompose(file, {
      error: 'services.web.environment.API_KEY is required',
    });

    const { result } = renderProjects({
      containers: [],
      health: new Map(),
      options: { active: true, cwd: dir },
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
    });
    const [disk] = result.current.diskProjects;
    expect(disk.name).toBe('broken');
    expect(disk.error).toContain('API_KEY is required');
    expect(disk.services).toEqual([]);
    expect(result.current.projects.map((project) => project.name)).toEqual([
      'broken',
    ]);
    expect(result.current.summaries.get('broken')).toMatchObject({
      state: 'never',
      headline: STRINGS.projects.summary.never(),
    });
    expect(result.current.rows.map((row) => row.kind)).toEqual([
      'separator',
      'project',
      'project-detail',
    ]);
  });

  test('runs disk discovery in the cwd override', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'override' });
    fake.setCompose(file, { services: ['one'] });

    const { result } = renderProjects({
      containers: [],
      health: new Map(),
      options: { active: true, cwd: dir },
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
    });
    const configCalls = fake
      .calls()
      .filter((call) => call.args.includes('config'));
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].cwd).toBe(dir);
  });

  test('remembers a label project outside cwd across down and plans up with its real identity', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const file1 = writeCompose(work, { name: 'shop' });
    const file2 = path.join(work, 'compose.override.yaml');
    const env = path.join(work, '.env');
    fs.writeFileSync(file2, 'services: {}\n');
    fs.writeFileSync(env, 'A=1\n');
    fake.setCompose(file1, { services: ['api', 'db'] });
    const options = { active: true, cwd };
    const labels = {
      [LABEL.workingDir]: work,
      [LABEL.configFiles]: `${file1},${file2}`,
      [LABEL.environmentFile]: env,
    };
    const container = makeContainer(
      'shop-api',
      'shop-api-1',
      'running',
      'shop',
      'api',
      labels
    );

    const { result, rerender } = renderProjects({
      containers: [container],
      health: new Map([['shop-api', makeVerdict('running', 'ok')]]),
      options,
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
      expect(result.current.discovering).toBe(false);
    });
    expect(result.current.projects).toHaveLength(1);
    expect(result.current.projects[0].source).not.toBe('disk');

    await act(async () => {
      await result.current.refreshDiskProjects();
    });
    expect(result.current.projects).toHaveLength(1);
    expect(result.current.projects[0].source).not.toBe('disk');

    const configCallsBeforeDown = fake
      .calls()
      .filter((call) => call.args.includes('config')).length;
    expect(configCallsBeforeDown).toBeGreaterThanOrEqual(2);

    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(
      fake.calls().filter((call) => call.args.includes('config')).length
    ).toBe(configCallsBeforeDown);

    expect(result.current.projects).toHaveLength(1);
    const project = result.current.projects[0];
    expect(project).toMatchObject({
      name: 'shop',
      source: 'disk',
      identity: 'label',
      hasContainers: false,
      workingDir: work,
      configFiles: [file1, file2],
      environmentFiles: [env],
      containers: [],
      services: ['api', 'db'],
      error: null,
    });
    expect(result.current.summaries.get('shop')).toMatchObject({
      state: 'never',
      headline: STRINGS.projects.summary.never(),
    });
    expect(result.current.rows.map((row) => row.kind)).toEqual([
      'separator',
      'project',
      'project-detail',
    ]);

    const plan = planComposeAction(project, 'up');
    expect(plan.ok).toBe(true);
    expect(plan.steps[0].spawnArgs).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      file1,
      '-f',
      file2,
      '--env-file',
      env,
      'up',
      '-d',
    ]);
    expect(plan.steps[0].display).toBe(
      `docker compose -p shop -f ${file1} -f ${file2} --env-file ${env} up -d`
    );
    expect(plan.steps[0].cwd).toBe(work);
  });

  test('remembers a label project in cwd across down and plans up with its real identity', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const file1 = writeCompose(cwd, { name: 'shop' });
    const file2 = path.join(cwd, 'compose.override.yaml');
    const env = path.join(cwd, '.env');
    fs.writeFileSync(file2, 'services: {}\n');
    fs.writeFileSync(env, 'A=1\n');
    fake.setCompose(file1, { services: ['api', 'db'] });
    const options = { active: true, cwd };
    const labels = {
      [LABEL.workingDir]: cwd,
      [LABEL.configFiles]: `${file1},${file2}`,
      [LABEL.environmentFile]: env,
    };
    const container = makeContainer(
      'shop-api',
      'shop-api-1',
      'running',
      'shop',
      'api',
      labels
    );

    const { result, rerender } = renderProjects({
      containers: [container],
      health: new Map([['shop-api', makeVerdict('running', 'ok')]]),
      options,
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
      expect(result.current.discovering).toBe(false);
    });

    await act(async () => {
      await result.current.refreshDiskProjects();
    });
    const configCallsBeforeDown = fake
      .calls()
      .filter((call) => call.args.includes('config')).length;

    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(
      fake.calls().filter((call) => call.args.includes('config')).length
    ).toBe(configCallsBeforeDown);
    expect(result.current.projects).toHaveLength(1);
    const project = result.current.projects[0];
    expect(project).toMatchObject({
      name: 'shop',
      source: 'disk',
      identity: 'label',
      workingDir: cwd,
      configFiles: [file1, file2],
      environmentFiles: [env],
      services: ['api', 'db'],
    });
    const plan = planComposeAction(project, 'up');
    expect(plan.ok).toBe(true);
    expect(plan.steps[0].spawnArgs).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      file1,
      '-f',
      file2,
      '--env-file',
      env,
      'up',
      '-d',
    ]);
    expect(plan.steps[0].cwd).toBe(cwd);
  });

  test('keeps remembered identity values when later labels omit them and updates with newer values', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const file1 = writeCompose(work, { name: 'shop' });
    const file2 = path.join(work, 'compose.override.yaml');
    const env1 = path.join(work, '.env');
    const env2 = path.join(work, '.env.production');
    fs.writeFileSync(file2, 'services: {}\n');
    fs.writeFileSync(env1, 'A=1\n');
    fs.writeFileSync(env2, 'A=2\n');
    fake.setCompose(file1, { services: ['api'] });
    const options = { active: true, cwd };
    const fullLabels = {
      [LABEL.workingDir]: work,
      [LABEL.configFiles]: `${file1},${file2}`,
      [LABEL.environmentFile]: env1,
    };
    const withPaths = makeContainer(
      'shop-api',
      'shop-api-1',
      'running',
      'shop',
      'api',
      fullLabels
    );
    const withoutPaths = makeContainer(
      'shop-api',
      'shop-api-1',
      'running',
      'shop',
      'api'
    );
    const withNewerEnv = makeContainer(
      'shop-api',
      'shop-api-1',
      'running',
      'shop',
      'api',
      {
        [LABEL.workingDir]: work,
        [LABEL.configFiles]: `${file1},${file2}`,
        [LABEL.environmentFile]: env2,
      }
    );

    const { result, rerender } = renderProjects({
      containers: [withPaths],
      health: new Map([['shop-api', makeVerdict('running', 'ok')]]),
      options,
    });
    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(1);
      expect(result.current.discovering).toBe(false);
    });

    act(() => {
      rerender({
        containers: [withoutPaths],
        health: new Map([['shop-api', makeVerdict('running', 'ok')]]),
        options,
      });
    });
    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });

    expect(result.current.projects[0]).toMatchObject({
      name: 'shop',
      identity: 'label',
      workingDir: work,
      configFiles: [file1, file2],
      environmentFiles: [env1],
    });

    act(() => {
      rerender({
        containers: [withNewerEnv],
        health: new Map([['shop-api', makeVerdict('running', 'ok')]]),
        options,
      });
    });
    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });

    expect(result.current.projects[0]).toMatchObject({
      name: 'shop',
      identity: 'label',
      workingDir: work,
      configFiles: [file1, file2],
      environmentFiles: [env2],
    });
  });

  test('scans a remembered working_dir on manual refresh after labels appear', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const file = writeCompose(work, { name: 'shop' });
    fake.setCompose(file, { services: ['web'] });
    const options = { active: true, cwd };
    const container = makeContainer(
      'shop-api',
      'shop-api-1',
      'running',
      'shop',
      'api',
      {
        [LABEL.workingDir]: work,
        [LABEL.configFiles]: file,
      }
    );

    const { result, rerender } = renderProjects({
      containers: [],
      health: new Map(),
      options,
    });
    await waitFor(() => {
      expect(result.current.discovering).toBe(false);
    });
    expect(result.current.diskProjects).toEqual([]);

    act(() => {
      rerender({
        containers: [container],
        health: new Map([['shop-api', makeVerdict('running', 'ok')]]),
        options,
      });
    });
    await act(async () => {
      await result.current.refreshDiskProjects();
    });
    expect(result.current.diskProjects).toHaveLength(1);
    expect(result.current.projects[0].source).not.toBe('disk');

    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });
    expect(result.current.projects).toHaveLength(1);
    expect(result.current.projects[0]).toMatchObject({
      name: 'shop',
      source: 'disk',
      identity: 'label',
      workingDir: work,
      configFiles: [file],
    });
  });

  test('keeps a custom-filename remembered project visible after down with its full identity', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const file = writeCompose(work, {
      filename: 'docker-compose.dev.yml',
      name: 'ignored',
      content: 'services:\n  web:\n    image: nginx\n',
    });
    const env = path.join(work, '.env.dev');
    fs.writeFileSync(env, 'A=1\n');
    fake.setCompose(file, { services: ['web', 'extra'] });
    const options = { active: true, cwd };
    const label = {
      [LABEL.workingDir]: work,
      [LABEL.configFiles]: file,
      [LABEL.environmentFile]: env,
    };
    const container = makeContainer(
      'dev-web',
      'devproj-web-1',
      'running',
      'devproj',
      'web',
      label
    );

    const { result, rerender } = renderProjects({
      containers: [],
      health: new Map(),
      options,
    });
    await waitFor(() => {
      expect(result.current.discovering).toBe(false);
    });
    expect(result.current.diskProjects).toEqual([]);

    act(() => {
      rerender({
        containers: [container],
        health: new Map([['dev-web', makeVerdict('running', 'ok')]]),
        options,
      });
    });
    await act(async () => {
      await result.current.refreshDiskProjects();
    });
    expect(result.current.diskProjects).toHaveLength(1);
    expect(result.current.projects).toHaveLength(1);
    expect(result.current.projects[0].source).not.toBe('disk');

    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });

    expect(result.current.projects).toHaveLength(1);
    const project = result.current.projects[0];
    expect(project).toMatchObject({
      name: 'devproj',
      source: 'disk',
      identity: 'label',
      hasContainers: false,
      workingDir: work,
      configFiles: [file],
      environmentFiles: [env],
      containers: [],
      services: ['web', 'extra'],
      error: null,
    });
    expect(project.file).toMatchObject({
      path: file,
      dir: work,
      filename: 'docker-compose.dev.yml',
      projectName: 'devproj',
      configFiles: [file],
      services: ['web', 'extra'],
      error: null,
    });
    expect(result.current.rows.map((row) => row.kind)).toEqual([
      'separator',
      'project',
      'project-detail',
    ]);
    expect(result.current.summaries.get('devproj')).toMatchObject({
      state: 'never',
      headline: STRINGS.projects.summary.never(),
    });
    const plan = planComposeAction(project, 'up');
    expect(plan.ok).toBe(true);
    expect(plan.steps[0].spawnArgs).toEqual([
      'compose',
      '-p',
      'devproj',
      '-f',
      file,
      '--env-file',
      env,
      'up',
      '-d',
    ]);
    expect(plan.steps[0].display).toBe(
      `docker compose -p devproj -f ${file} --env-file ${env} up -d`
    );
    expect(plan.steps[0].cwd).toBe(work);
    expect(result.current.diskProjects).toHaveLength(1);
    expect(
      result.current.rows.filter((row) => row.kind === 'project')
    ).toHaveLength(1);

    fs.unlinkSync(file);
    await act(async () => {
      await result.current.refreshDiskProjects();
    });
    expect(result.current.diskProjects).toEqual([]);
    expect(result.current.projects).toEqual([]);
    expect(result.current.rows).toEqual([]);
  });

  test('keeps two remembered projects sharing one config file independent across down states', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const file = writeCompose(work, {
      filename: 'docker-compose.shared.yml',
      name: 'ignored',
      content: 'services:\n  web:\n    image: nginx\n',
    });
    fake.setCompose(file, { services: ['web'] });
    const options = { active: true, cwd };
    const shared = {
      [LABEL.workingDir]: work,
      [LABEL.configFiles]: file,
    };
    const containerA = makeContainer(
      'a-web',
      'a-web-1',
      'running',
      'a',
      'web',
      shared
    );
    const containerB = makeContainer(
      'b-web',
      'b-web-1',
      'running',
      'b',
      'web',
      shared
    );

    const { result, rerender } = renderProjects({
      containers: [containerA, containerB],
      health: new Map([
        ['a-web', makeVerdict('running', 'ok')],
        ['b-web', makeVerdict('running', 'ok')],
      ]),
      options,
    });

    await waitFor(() => {
      expect(result.current.diskProjects).toHaveLength(2);
      expect(result.current.discovering).toBe(false);
    });
    expect(result.current.projects.map((project) => project.name)).toEqual([
      'a',
      'b',
    ]);
    expect(
      result.current.projects.every((project) => project.source !== 'disk')
    ).toBe(true);

    act(() => {
      rerender({
        containers: [containerB],
        health: new Map([['b-web', makeVerdict('running', 'ok')]]),
        options,
      });
    });

    expect(result.current.projects.map((project) => project.name)).toEqual([
      'b',
      'a',
    ]);
    const diskA = result.current.projects.find(
      (project) => project.name === 'a'
    );
    const labelB = result.current.projects.find(
      (project) => project.name === 'b'
    );
    expect(diskA).toMatchObject({
      name: 'a',
      source: 'disk',
      identity: 'label',
      hasContainers: false,
      workingDir: work,
      configFiles: [file],
      environmentFiles: [],
      containers: [],
      services: ['web'],
      error: null,
    });
    expect(labelB.source).not.toBe('disk');
    const planA = planComposeAction(diskA, 'up');
    expect(planA.ok).toBe(true);
    expect(planA.steps[0].spawnArgs).toEqual([
      'compose',
      '-p',
      'a',
      '-f',
      file,
      'up',
      '-d',
    ]);
    expect(planA.steps[0].cwd).toBe(work);
    const planB = planComposeAction(labelB, 'up');
    expect(planB.ok).toBe(true);
    expect(planB.steps[0].spawnArgs).toEqual([
      'compose',
      '-p',
      'b',
      '-f',
      file,
      'up',
      '-d',
    ]);
    expect(planB.steps[0].cwd).toBe(work);

    act(() => {
      rerender({ containers: [], health: new Map(), options });
    });

    expect(result.current.projects.map((project) => project.name)).toEqual([
      'a',
      'b',
    ]);
    for (const project of result.current.projects) {
      expect(project).toMatchObject({
        source: 'disk',
        identity: 'label',
        hasContainers: false,
        workingDir: work,
        configFiles: [file],
        environmentFiles: [],
        containers: [],
        services: ['web'],
        error: null,
      });
      expect(project.file).toMatchObject({
        path: file,
        dir: work,
        filename: 'docker-compose.shared.yml',
        projectName: project.name,
        configFiles: [file],
        services: ['web'],
        error: null,
      });
      const plan = planComposeAction(project, 'up');
      expect(plan.ok).toBe(true);
      expect(plan.steps[0].spawnArgs).toEqual([
        'compose',
        '-p',
        project.name,
        '-f',
        file,
        'up',
        '-d',
      ]);
    }
  });

  test('restores PATH after the fake docker environment is cleaned up', () => {
    const before = process.env.PATH;
    const bin = createFakeDockerEnv();
    const restore = bin.install();
    expect(process.env.PATH).not.toBe(before);
    restore();
    bin.cleanup();
    expect(process.env.PATH).toBe(before);
  });
});
