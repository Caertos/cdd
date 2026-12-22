/**
 * @jest-environment node
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractProjectInfo,
  groupByProject,
  summarizeProject,
  flattenProjectRows,
  serviceNameOf,
  discoverDiskProjects,
  mergeProjectLists,
} from '../src/helpers/projects.js';
import {
  terminateActiveComposeProcessesSync,
  resetComposeAvailabilityCache,
  resolveComposeTarget,
  planComposeAction,
} from '../src/helpers/composeService.js';
import { createFakeDockerEnv } from './support/fakeDocker.js';
import { STRINGS } from '../src/helpers/strings.js';

const LABEL = {
  project: 'com.docker.compose.project',
  service: 'com.docker.compose.service',
  workingDir: 'com.docker.compose.project.working_dir',
  configFiles: 'com.docker.compose.project.config_files',
  environmentFile: 'com.docker.compose.project.environment_file',
  containerNumber: 'com.docker.compose.container-number',
};

const cleanups = [];

afterEach(() => {
  terminateActiveComposeProcessesSync();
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

function labels(project, service, extra = {}) {
  const out = { [LABEL.project]: project };
  if (service !== undefined) out[LABEL.service] = service;
  return { ...out, ...extra };
}

function makeContainer(id, name, state, labelSet = {}) {
  return { id, name, state, labels: labelSet };
}

function makeVerdict(code, level = 'ok') {
  return { code, level, headline: code, facts: {} };
}

function projectOf(containers, name = 'shop') {
  return {
    name,
    workingDir: null,
    configFiles: [],
    environmentFiles: [],
    containers,
  };
}

function labelProject(name, extra = {}) {
  return {
    name,
    workingDir: null,
    configFiles: [],
    environmentFiles: [],
    containers: [],
    ...extra,
  };
}

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdd-projects-test-'));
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
    logPath,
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

describe('extractProjectInfo', () => {
  test('reads every Compose label', () => {
    const info = extractProjectInfo({
      [LABEL.project]: 'shop',
      [LABEL.service]: 'db',
      [LABEL.workingDir]: '/srv/shop',
      [LABEL.configFiles]:
        '/srv/shop/compose.yaml, /srv/shop/compose.override.yaml',
      [LABEL.environmentFile]: '/srv/shop/.env, /srv/shop/.env.local',
      [LABEL.containerNumber]: '2',
    });
    expect(info).toEqual({
      project: 'shop',
      service: 'db',
      workingDir: '/srv/shop',
      configFiles: [
        '/srv/shop/compose.yaml',
        ' /srv/shop/compose.override.yaml',
      ],
      environmentFiles: ['/srv/shop/.env', ' /srv/shop/.env.local'],
      containerNumber: 2,
    });
  });

  test('parses comma-separated config files, dropping only blank entries and keeping raw values', () => {
    const info = extractProjectInfo({
      [LABEL.project]: 'shop',
      [LABEL.configFiles]: ' /a.yml , ,/b.yml,   , /c.yml ',
    });
    expect(info.configFiles).toEqual([' /a.yml ', '/b.yml', ' /c.yml ']);
  });

  test('parses comma-separated environment files, dropping only blank entries and keeping raw values', () => {
    const info = extractProjectInfo({
      [LABEL.project]: 'shop',
      [LABEL.environmentFile]:
        ' /srv/shop/.env , ,\x1b[31m/srv/shop/.env.local\x1b[0m,   ',
    });
    expect(info.environmentFiles).toEqual([
      ' /srv/shop/.env ',
      '\x1b[31m/srv/shop/.env.local\x1b[0m',
    ]);
  });

  test('project-only labels fill safe defaults', () => {
    const info = extractProjectInfo({ [LABEL.project]: 'shop' });
    expect(info).toEqual({
      project: 'shop',
      service: '',
      workingDir: null,
      configFiles: [],
      environmentFiles: [],
      containerNumber: null,
    });
  });

  test.each([
    ['non-numeric', 'two'],
    ['empty', ''],
    ['blank', '   '],
    ['negative', '-1'],
    ['decimal', '1.5'],
    ['exponent', '1e3'],
    ['overflow', '99999999999999999999999'],
  ])('invalid container number (%s) becomes null', (_label, value) => {
    const info = extractProjectInfo({
      [LABEL.project]: 'shop',
      [LABEL.containerNumber]: value,
    });
    expect(info.containerNumber).toBeNull();
  });

  test('container number is trimmed and zero is valid', () => {
    expect(
      extractProjectInfo({
        [LABEL.project]: 'shop',
        [LABEL.containerNumber]: ' 3 ',
      }).containerNumber
    ).toBe(3);
    expect(
      extractProjectInfo({
        [LABEL.project]: 'shop',
        [LABEL.containerNumber]: '0',
      }).containerNumber
    ).toBe(0);
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['string', 'not labels'],
    ['number', 42],
    ['array', []],
    ['empty object', {}],
  ])('%s labels return null', (_label, input) => {
    expect(extractProjectInfo(input)).toBeNull();
  });

  test('missing, blank or non-string project returns null', () => {
    expect(extractProjectInfo({ [LABEL.project]: '   ' })).toBeNull();
    expect(extractProjectInfo({ [LABEL.project]: 12 })).toBeNull();
    expect(extractProjectInfo({ [LABEL.project]: ['shop'] })).toBeNull();
  });

  test('non-string optional labels fall back safely', () => {
    const info = extractProjectInfo({
      [LABEL.project]: 'shop',
      [LABEL.service]: 7,
      [LABEL.workingDir]: { path: '/x' },
      [LABEL.configFiles]: ['/a.yml'],
      [LABEL.environmentFile]: ['/a.env'],
      [LABEL.containerNumber]: 2,
    });
    expect(info).toEqual({
      project: 'shop',
      service: '',
      workingDir: null,
      configFiles: [],
      environmentFiles: [],
      containerNumber: null,
    });
  });

  test('preserves raw project name, workingDir and file paths while keeping service display-safe', () => {
    const info = extractProjectInfo({
      [LABEL.project]: '  \x1b[31mshop\x1b[0m  ',
      [LABEL.service]: '\x1b[1mdb\x07',
      [LABEL.workingDir]: '/srv/\x1b[2Jshop ',
      [LABEL.configFiles]: '/srv/\x1b]8;;http://evil\x07shop/a.yml',
      [LABEL.environmentFile]: '/srv/\x1b[2Jshop/.env',
      [LABEL.containerNumber]: '\x1b[31m2\x1b[0m',
    });
    expect(info).toEqual({
      project: '  \x1b[31mshop\x1b[0m  ',
      service: 'db',
      workingDir: '/srv/\x1b[2Jshop ',
      configFiles: ['/srv/\x1b]8;;http://evil\x07shop/a.yml'],
      environmentFiles: ['/srv/\x1b[2Jshop/.env'],
      containerNumber: 2,
    });
  });

  test('keeps __proto__ and constructor values as plain data', () => {
    const protoProject = extractProjectInfo(labels('__proto__', 'constructor'));
    expect(protoProject.project).toBe('__proto__');
    expect(protoProject.service).toBe('constructor');
  });

  test('ignores inherited label keys', () => {
    const inheritedOnly = Object.create({
      [LABEL.project]: 'ghost',
      [LABEL.service]: 'ghost-db',
    });
    expect(extractProjectInfo(inheritedOnly)).toBeNull();

    const mixed = Object.create({ [LABEL.service]: 'inherited-db' });
    mixed[LABEL.project] = 'real';
    const info = extractProjectInfo(mixed);
    expect(info.project).toBe('real');
    expect(info.service).toBe('');
  });

  test('does not mutate the labels object', () => {
    const input = {
      [LABEL.project]: ' shop ',
      [LABEL.service]: ' db ',
      [LABEL.configFiles]: '/a.yml, /b.yml',
    };
    const snapshot = { ...input };
    extractProjectInfo(input);
    expect(input).toEqual(snapshot);
  });
});

describe('groupByProject', () => {
  const API = makeContainer('a-api', 'shop-api-1', 'running', {
    [LABEL.project]: 'shop',
    [LABEL.service]: 'api',
  });
  const DB = makeContainer('a-db', 'shop-db-1', 'running', {
    [LABEL.project]: 'shop',
    [LABEL.service]: 'db',
  });
  const WEB = makeContainer('b-web', 'blog-web-1', 'exited', {
    [LABEL.project]: 'blog',
    [LABEL.service]: 'web',
  });
  const LOOSE_A = makeContainer('l-a', 'scratch-a', 'running', {});
  const LOOSE_B = makeContainer('l-b', 'scratch-b', 'exited');

  test('groups by project and keeps loose containers in input order', () => {
    const result = groupByProject([API, LOOSE_A, WEB, DB, LOOSE_B]);
    expect(result.projects.map((p) => p.name)).toEqual(['blog', 'shop']);
    expect(result.projects[0].containers).toEqual([WEB]);
    expect(result.projects[1].containers).toEqual([API, DB]);
    expect(result.loose).toEqual([LOOSE_A, LOOSE_B]);
    expect(result.loose[0]).toBe(LOOSE_A);
    expect(result.projects[1].containers[0]).toBe(API);
  });

  test('sorts services by name', () => {
    const web = makeContainer(
      'id-web',
      'p-web-1',
      'running',
      labels('p', 'web')
    );
    const api = makeContainer(
      'id-api',
      'p-api-1',
      'running',
      labels('p', 'api')
    );
    const cache = makeContainer(
      'id-cache',
      'p-cache-1',
      'running',
      labels('p', 'cache')
    );
    const result = groupByProject([web, cache, api]);
    expect(result.projects[0].containers.map((c) => c.id)).toEqual([
      'id-api',
      'id-cache',
      'id-web',
    ]);
  });

  test('breaks same-service ties by container name and then id', () => {
    const z = makeContainer('id-z', 'zeta', 'running', labels('p', 'api'));
    const a2 = makeContainer('id-a2', 'alpha', 'running', labels('p', 'api'));
    const a1 = makeContainer('id-a1', 'alpha', 'running', labels('p', 'api'));
    const result = groupByProject([z, a2, a1]);
    expect(result.projects[0].containers.map((c) => c.id)).toEqual([
      'id-a1',
      'id-a2',
      'id-z',
    ]);
  });

  test('missing service sorts as empty and then by name/id', () => {
    const withoutService = makeContainer(
      'id-nosvc-z',
      'zeta',
      'running',
      labels('p')
    );
    const withoutServiceA = makeContainer(
      'id-nosvc-a',
      'alpha',
      'running',
      labels('p')
    );
    const api = makeContainer('id-api', 'api', 'running', labels('p', 'api'));
    const result = groupByProject([api, withoutService, withoutServiceA]);
    expect(result.projects[0].containers.map((c) => c.id)).toEqual([
      'id-nosvc-a',
      'id-nosvc-z',
      'id-api',
    ]);
  });

  test('sanitizes service names before sorting', () => {
    const web = makeContainer(
      'id-web',
      'p-web',
      'running',
      labels('p', '\x1b[31mweb\x1b[0m')
    );
    const api = makeContainer(
      'id-api',
      'p-api',
      'running',
      labels('p', ' api ')
    );
    const result = groupByProject([web, api]);
    expect(result.projects[0].containers.map((c) => c.id)).toEqual([
      'id-api',
      'id-web',
    ]);
  });

  test('groups by raw project name so control characters never collide with a real project', () => {
    const spoofed = makeContainer(
      'id-spoof',
      'spoof-api',
      'running',
      labels('\x1b[31mshop\x1b[0m', 'api')
    );
    const real = makeContainer(
      'id-real',
      'real-api',
      'running',
      labels('shop', 'api')
    );
    const result = groupByProject([spoofed, real]);
    expect(result.projects.map((p) => p.name)).toEqual([
      '\x1b[31mshop\x1b[0m',
      'shop',
    ]);
    expect(result.projects[0].containers).toEqual([spoofed]);
    expect(result.projects[1].containers).toEqual([real]);
  });

  test('keeps raw workingDir, configFiles and environmentFiles from labels', () => {
    const container = makeContainer(
      'id-raw',
      'p-api',
      'running',
      labels('p', 'api', {
        [LABEL.workingDir]: '/srv/p ',
        [LABEL.configFiles]: ' /srv/p/compose.yaml , /srv/p/extra.yaml',
        [LABEL.environmentFile]: '/srv/p/.env\x07',
      })
    );
    const result = groupByProject([container]);
    expect(result.projects[0].workingDir).toBe('/srv/p ');
    expect(result.projects[0].configFiles).toEqual([
      ' /srv/p/compose.yaml ',
      ' /srv/p/extra.yaml',
    ]);
    expect(result.projects[0].environmentFiles).toEqual(['/srv/p/.env\x07']);
  });

  test('takes workingDir, configFiles and environmentFiles from the first container that has them', () => {
    const first = makeContainer('id-1', 'one', 'running', labels('p', 'one'));
    const second = makeContainer(
      'id-2',
      'two',
      'running',
      labels('p', 'two', {
        [LABEL.workingDir]: '/srv/p',
        [LABEL.configFiles]: '/srv/p/compose.yaml, /srv/p/extra.yaml',
        [LABEL.environmentFile]: '/srv/p/.env',
      })
    );
    const third = makeContainer(
      'id-3',
      'three',
      'running',
      labels('p', 'three', {
        [LABEL.workingDir]: '/other',
        [LABEL.configFiles]: '/other/compose.yaml',
        [LABEL.environmentFile]: '/other/.env',
      })
    );
    const result = groupByProject([first, second, third]);
    expect(result.projects[0].workingDir).toBe('/srv/p');
    expect(result.projects[0].configFiles).toEqual([
      '/srv/p/compose.yaml',
      ' /srv/p/extra.yaml',
    ]);
    expect(result.projects[0].environmentFiles).toEqual(['/srv/p/.env']);
  });

  test('leaves workingDir null and file lists empty when no container has them', () => {
    const only = makeContainer(
      'only',
      'p-only',
      'running',
      labels('p', 'only')
    );
    const result = groupByProject([only]);
    expect(result.projects).toHaveLength(1);
    expect(result.projects[0]).toMatchObject({
      name: 'p',
      workingDir: null,
      configFiles: [],
      environmentFiles: [],
      containers: [only],
    });
  });

  test('handles empty and non-array input', () => {
    expect(groupByProject([])).toEqual({ projects: [], loose: [] });
    expect(groupByProject(null)).toEqual({ projects: [], loose: [] });
    expect(groupByProject(undefined)).toEqual({ projects: [], loose: [] });
    expect(groupByProject('nope')).toEqual({ projects: [], loose: [] });
    expect(groupByProject(42)).toEqual({ projects: [], loose: [] });
  });

  test('skips null and non-object entries safely', () => {
    const valid = makeContainer(
      'valid',
      'valid-name',
      'running',
      labels('p', 'api')
    );
    const result = groupByProject([null, undefined, 'str', 42, valid]);
    expect(result.projects).toHaveLength(1);
    expect(result.projects[0].containers).toEqual([valid]);
    expect(result.loose).toEqual([]);
  });

  test('works with __proto__ and constructor as project names', () => {
    const proto = makeContainer(
      'p1',
      'proto-1',
      'running',
      labels('__proto__', 'api')
    );
    const ctor = makeContainer(
      'c1',
      'ctor-1',
      'running',
      labels('constructor', 'api')
    );
    const result = groupByProject([proto, ctor]);
    expect(result.projects.map((p) => p.name)).toEqual([
      '__proto__',
      'constructor',
    ]);
    expect(result.projects.map((p) => p.containers.length)).toEqual([1, 1]);
    expect(result.loose).toEqual([]);
  });

  test('does not mutate the input array or its containers', () => {
    const list = [WEB, API, DB];
    const snapshot = [...list];
    const before = list.map((c) => ({ ...c, labels: { ...c.labels } }));
    const result = groupByProject(list);
    expect(list).toEqual(snapshot);
    expect(list).toEqual(before);
    expect(result.projects[1].containers.map((c) => c.id)).toEqual([
      'a-api',
      'a-db',
    ]);
  });
});

describe('summarizeProject', () => {
  test('up when every container runs and every verdict is ok', () => {
    const containers = [
      makeContainer('a', 'shop-api-1', 'running', labels('shop', 'api')),
      makeContainer('b', 'shop-db-1', 'running', labels('shop', 'db')),
      makeContainer('c', 'shop-cache-1', 'running', labels('shop', 'cache')),
    ];
    const health = new Map([
      ['a', makeVerdict('running', 'ok')],
      ['b', makeVerdict('starting', 'ok')],
      ['c', makeVerdict('running', 'ok')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary).toEqual({
      state: 'up',
      running: 3,
      total: 3,
      failingServices: [],
      headline: STRINGS.projects.summary.up(3, 3),
    });
    expect(summary.headline).toBe('3 of 3 running');
  });

  test('up when verdicts are missing entirely', () => {
    const containers = [
      makeContainer('a', 'p-api', 'running', labels('p', 'api')),
      makeContainer('b', 'p-db', 'running', labels('p', 'db')),
    ];
    expect(summarizeProject(projectOf(containers), new Map()).state).toBe('up');
    expect(summarizeProject(projectOf(containers)).state).toBe('up');
    expect(summarizeProject(projectOf(containers), null).state).toBe('up');
    expect(summarizeProject(projectOf(containers), {}).state).toBe('up');
  });

  test('partial when only some containers are running', () => {
    const containers = [
      makeContainer('a', 'p-api', 'running', labels('p', 'api')),
      makeContainer('b', 'p-db', 'running', labels('p', 'db')),
      makeContainer('c', 'p-cache', 'exited', labels('p', 'cache')),
    ];
    const health = new Map([
      ['a', makeVerdict('running', 'ok')],
      ['b', makeVerdict('running', 'ok')],
      ['c', makeVerdict('stopped', 'idle')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.state).toBe('partial');
    expect(summary.running).toBe(2);
    expect(summary.total).toBe(3);
    expect(summary.failingServices).toEqual([]);
    expect(summary.headline).toBe(STRINGS.projects.summary.partial(2, 3));
    expect(summary.headline).toBe('2 of 3 running');
  });

  test('partial when all run but any verdict is not ok', () => {
    const containers = [
      makeContainer('a', 'p-api', 'running', labels('p', 'api')),
      makeContainer('b', 'p-db', 'running', labels('p', 'db')),
    ];
    const health = new Map([
      ['a', makeVerdict('running', 'ok')],
      ['b', makeVerdict('unhealthy', 'warn')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.state).toBe('partial');
    expect(summary.running).toBe(2);
    expect(summary.total).toBe(2);
    expect(summary.headline).toBe(STRINGS.projects.summary.partial(2, 2));
  });

  test('failing names each failed service in project order and dedupes', () => {
    const containers = [
      makeContainer('a', 'p-api', 'running', labels('p', 'api')),
      makeContainer('b', 'p-db-1', 'exited', labels('p', 'db')),
      makeContainer('c', 'p-db-2', 'exited', labels('p', 'db')),
      makeContainer('d', 'p-cache', 'exited', labels('p', 'cache')),
    ];
    const health = new Map([
      ['a', makeVerdict('running', 'ok')],
      ['b', makeVerdict('crashed', 'fail')],
      ['c', makeVerdict('crashed', 'fail')],
      ['d', makeVerdict('crash-loop', 'fail')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.state).toBe('failing');
    expect(summary.running).toBe(1);
    expect(summary.total).toBe(4);
    expect(summary.failingServices).toEqual(['db', 'cache']);
    expect(summary.headline).toBe(
      STRINGS.projects.summary.failing(1, 4, 'db, cache')
    );
    expect(summary.headline).toBe('1 of 4 running · db, cache failed');
  });

  test('failing takes precedence over down and up', () => {
    const stopped = makeContainer('a', 'p-api', 'exited', labels('p', 'api'));
    const downFail = new Map([['a', makeVerdict('crash-loop', 'fail')]]);
    const down = summarizeProject(projectOf([stopped]), downFail);
    expect(down.state).toBe('failing');
    expect(down.running).toBe(0);
    expect(down.failingServices).toEqual(['api']);
    expect(down.headline).toBe(STRINGS.projects.summary.failing(0, 1, 'api'));

    const running = makeContainer('b', 'p-web', 'running', labels('p', 'web'));
    const upFail = new Map([['b', makeVerdict('crashed', 'fail')]]);
    const up = summarizeProject(projectOf([running]), upFail);
    expect(up.state).toBe('failing');
    expect(up.failingServices).toEqual(['web']);
  });

  test('down when none run, even with idle or stopped verdicts', () => {
    const containers = [
      makeContainer('a', 'p-api', 'exited', labels('p', 'api')),
      makeContainer('b', 'p-db', 'exited', labels('p', 'db')),
    ];
    const health = new Map([
      ['a', makeVerdict('stopped', 'idle')],
      ['b', makeVerdict('unknown', 'idle')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary).toEqual({
      state: 'down',
      running: 0,
      total: 2,
      failingServices: [],
      headline: STRINGS.projects.summary.down(),
    });
    expect(summary.headline).toBe('stopped');
  });

  test('empty project is down', () => {
    const summary = summarizeProject(projectOf([]), new Map());
    expect(summary).toEqual({
      state: 'down',
      running: 0,
      total: 0,
      failingServices: [],
      headline: STRINGS.projects.summary.down(),
    });
  });

  test('disk projects are reported as never started', () => {
    const disk = {
      name: 'blog-new',
      source: 'disk',
      hasContainers: false,
      services: ['web', 'db'],
      containers: [],
    };
    const summary = summarizeProject(disk, new Map());
    expect(summary).toEqual({
      state: 'never',
      running: 0,
      total: 0,
      failingServices: [],
      headline: STRINGS.projects.summary.never(),
    });
    expect(summary.headline).toBe('never started');
  });

  test('missing container state falls back to running verdict codes', () => {
    const containers = [
      { id: 'a', name: 'a', labels: labels('p', 'a') },
      { id: 'b', name: 'b', state: 7, labels: labels('p', 'b') },
      { id: 'c', name: 'c', labels: labels('p', 'c') },
      { id: 'd', name: 'd', labels: labels('p', 'd') },
      { id: 'e', name: 'e', labels: labels('p', 'e') },
    ];
    const health = new Map([
      ['a', makeVerdict('running', 'ok')],
      ['b', makeVerdict('starting', 'ok')],
      ['c', makeVerdict('unhealthy', 'warn')],
      ['d', makeVerdict('restarting', 'warn')],
      ['e', makeVerdict('stopped', 'idle')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.running).toBe(4);
    expect(summary.total).toBe(5);
    expect(summary.state).toBe('partial');
  });

  test('explicit non-running state wins over a running verdict', () => {
    const containers = [
      { id: 'a', name: 'a', state: 'exited', labels: labels('p', 'a') },
    ];
    const health = new Map([['a', makeVerdict('running', 'ok')]]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.running).toBe(0);
    expect(summary.state).toBe('down');
  });

  test('failing service falls back to sanitized container name then unknown', () => {
    const containers = [
      makeContainer('plain', '  \x1b[31mworker\x1b[0m  ', 'exited', {}),
      { id: 'nameless', state: 'exited', labels: {} },
      makeContainer('partial', 'shown-name', 'exited', labels('p')),
    ];
    const health = new Map([
      ['plain', makeVerdict('crashed', 'fail')],
      ['nameless', makeVerdict('crashed', 'fail')],
      ['partial', makeVerdict('crashed', 'fail')],
    ]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.failingServices).toEqual([
      'worker',
      STRINGS.projects.unknownService,
      'shown-name',
    ]);
    expect(STRINGS.projects.unknownService).toBe('unknown');
  });

  test('failing service names are sanitized', () => {
    const containers = [
      makeContainer('a', 'p-db', 'exited', labels('p', '\x1b[31m db \x1b[0m')),
    ];
    const health = new Map([['a', makeVerdict('crashed', 'fail')]]);
    const summary = summarizeProject(projectOf(containers), health);
    expect(summary.failingServices).toEqual(['db']);
  });
});

describe('flattenProjectRows', () => {
  const api = makeContainer(
    'a1',
    'shop-api-1',
    'running',
    labels('shop', 'api')
  );
  const db = makeContainer('a2', 'shop-db-1', 'running', labels('shop', 'db'));
  const web = makeContainer(
    'b1',
    'blog-web-1',
    'running',
    labels('blog', 'web')
  );
  const looseOne = makeContainer('l1', 'scratch-1', 'running', {});
  const looseTwo = makeContainer('l2', 'scratch-2', 'exited', {});

  const shop = {
    name: 'shop',
    workingDir: null,
    configFiles: [],
    containers: [api, db],
  };
  const blog = {
    name: 'blog',
    workingDir: null,
    configFiles: [],
    containers: [web],
  };

  test('produces project, service, separator and loose rows in order', () => {
    const rows = flattenProjectRows(
      [shop, blog],
      [looseOne, looseTwo],
      new Set()
    );
    expect(rows.map((row) => row.kind)).toEqual([
      'project',
      'service',
      'service',
      'project',
      'service',
      'separator',
      'service',
      'service',
    ]);
    expect(rows[0]).toEqual({
      kind: 'project',
      id: 'project:shop',
      project: shop,
    });
    expect(rows[1]).toEqual({
      kind: 'service',
      id: 'container:a1',
      container: api,
      service: 'api',
      project: shop,
      loose: false,
    });
    expect(rows[2].id).toBe('container:a2');
    expect(rows[2].service).toBe('db');
    expect(rows[3].id).toBe('project:blog');
    expect(rows[4].service).toBe('web');
    expect(rows[5]).toEqual({
      kind: 'separator',
      id: null,
      label: STRINGS.projects.loose,
    });
    expect(rows[6]).toMatchObject({
      kind: 'service',
      id: 'container:l1',
      service: 'scratch-1',
      project: null,
      loose: true,
    });
    expect(rows[7].id).toBe('container:l2');
    expect(rows[7].loose).toBe(true);
  });

  test('omits service rows for collapsed projects but keeps the project row', () => {
    const rows = flattenProjectRows([shop, blog], [], new Set(['shop']));
    expect(rows.map((r) => r.id)).toEqual([
      'project:shop',
      'project:blog',
      'container:b1',
    ]);
    expect(rows[0].kind).toBe('project');
    expect(rows[0].project).toBe(shop);
  });

  test('omits the loose separator when there are no loose containers', () => {
    const rows = flattenProjectRows([shop], [], new Set());
    expect(rows.some((row) => row.kind === 'separator')).toBe(false);
    expect(rows.map((row) => row.kind)).toEqual([
      'project',
      'service',
      'service',
    ]);
  });

  test('ids are stable and unique across repeated calls', () => {
    const rows = flattenProjectRows([shop, blog], [looseOne], new Set());
    const again = flattenProjectRows([shop, blog], [looseOne], new Set());
    expect(rows).toEqual(again);
    const ids = rows.filter((r) => r.kind !== 'separator').map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    rows
      .filter((r) => r.kind !== 'separator')
      .forEach((r) => {
        expect(r.id).toMatch(/^(project|container):.+/);
      });
    expect(rows.find((r) => r.kind === 'separator').id).toBeNull();
  });

  test('collapsed state works for __proto__ and constructor project names', () => {
    const protoProject = {
      name: '__proto__',
      workingDir: null,
      configFiles: [],
      containers: [
        makeContainer('p1', 'proto-1', 'running', labels('__proto__', 'api')),
      ],
    };
    const ctorProject = {
      name: 'constructor',
      workingDir: null,
      configFiles: [],
      containers: [
        makeContainer('c1', 'ctor-1', 'running', labels('constructor', 'api')),
      ],
    };

    const protoCollapsed = flattenProjectRows(
      [protoProject, ctorProject],
      [],
      new Set(['__proto__'])
    );
    expect(protoCollapsed.map((r) => r.id)).toEqual([
      'project:__proto__',
      'project:constructor',
      'container:c1',
    ]);

    const ctorCollapsed = flattenProjectRows(
      [protoProject, ctorProject],
      [],
      new Set(['constructor'])
    );
    expect(ctorCollapsed.map((r) => r.id)).toEqual([
      'project:__proto__',
      'container:p1',
      'project:constructor',
    ]);
  });

  test('handles missing or invalid arguments safely', () => {
    expect(flattenProjectRows()).toEqual([]);
    expect(flattenProjectRows(null, [looseOne], new Set())).toEqual([]);
    expect(flattenProjectRows('nope', [], new Set())).toEqual([]);
    expect(flattenProjectRows([], undefined, undefined)).toEqual([]);
    const expanded = flattenProjectRows([shop], 'not-an-array', null);
    expect(expanded.map((r) => r.id)).toEqual([
      'project:shop',
      'container:a1',
      'container:a2',
    ]);
    expect(flattenProjectRows([], [looseOne], {})).toHaveLength(2);
  });

  test('service names fall back to sanitized container name then unknown', () => {
    const named = makeContainer(
      'n1',
      '  \x1b[31mscratch\x1b[0m  ',
      'running',
      {}
    );
    const nameless = { id: 'n2', state: 'running', labels: {} };
    const labeled = makeContainer(
      'n3',
      'ignored-name',
      'running',
      labels('p', ' api ')
    );
    const rows = flattenProjectRows([], [named, nameless, labeled], new Set());
    expect(
      rows.filter((r) => r.kind === 'service').map((r) => r.service)
    ).toEqual(['scratch', STRINGS.projects.unknownService, 'api']);
  });

  const disk = {
    name: 'blog-new',
    source: 'disk',
    hasContainers: false,
    file: {
      path: '/srv/blog-new/compose.yaml',
      dir: '/srv/blog-new',
      filename: 'compose.yaml',
      projectName: 'blog-new',
      services: ['web', 'db'],
      error: null,
    },
    services: ['web', 'db'],
    error: null,
    workingDir: '/srv/blog-new',
    configFiles: ['/srv/blog-new/compose.yaml'],
    environmentFiles: [],
    containers: [],
    realPath: '/srv/blog-new/compose.yaml',
  };

  test('appends disk projects in an In this folder section with a detail row after loose rows', () => {
    const rows = flattenProjectRows([shop, disk], [looseOne], new Set());
    expect(rows.map((row) => row.kind)).toEqual([
      'project',
      'service',
      'service',
      'separator',
      'service',
      'separator',
      'project',
      'project-detail',
    ]);
    expect(rows[5]).toEqual({
      kind: 'separator',
      id: null,
      label: STRINGS.projects.inThisFolder,
    });
    expect(rows[6]).toEqual({
      kind: 'project',
      id: 'project:blog-new',
      project: disk,
    });
    expect(rows[7]).toEqual({
      kind: 'project-detail',
      id: null,
      project: disk,
    });
  });

  test('keeps the disk project row and detail row even when collapsed', () => {
    const rows = flattenProjectRows([disk], [], new Set(['blog-new']));
    expect(rows.map((row) => row.kind)).toEqual([
      'separator',
      'project',
      'project-detail',
    ]);
    expect(rows[1].id).toBe('project:blog-new');
    expect(rows[2]).toEqual({
      kind: 'project-detail',
      id: null,
      project: disk,
    });
  });
});

describe('serviceNameOf', () => {
  test('uses the Compose service, then sanitized name, then unknown', () => {
    expect(
      serviceNameOf(makeContainer('a', 'p-db', 'running', labels('p', 'db')))
    ).toBe('db');
    expect(
      serviceNameOf(
        makeContainer('b', '  \x1b[1mmanual\x1b[0m  ', 'running', {})
      )
    ).toBe('manual');
    expect(serviceNameOf({ id: 'c', state: 'running' })).toBe(
      STRINGS.projects.unknownService
    );
  });

  test('is safe for missing or untrusted input', () => {
    expect(serviceNameOf(null)).toBe(STRINGS.projects.unknownService);
    expect(serviceNameOf(undefined)).toBe(STRINGS.projects.unknownService);
    expect(serviceNameOf({})).toBe(STRINGS.projects.unknownService);
    expect(serviceNameOf({ name: 12, labels: { [LABEL.project]: 'p' } })).toBe(
      STRINGS.projects.unknownService
    );
  });
});

describe('STRINGS.projects.startNote', () => {
  test('is a non-empty English notice mentioning YAML', () => {
    const note = STRINGS.projects.startNote;
    expect(typeof note).toBe('string');
    expect(note.trim().length).toBeGreaterThan(0);
    expect(note).toMatch(/YAML/);
    expect(note).toMatch(/start/i);
  });
});

describe('discoverDiskProjects', () => {
  test('finds a compose file in cwd, reads its services and shapes the disk project', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    writeCompose(dir, { filename: 'docker-compose.yml', name: 'alpha' });
    const chosen = writeCompose(dir, { filename: 'compose.yml', name: 'alpha' });
    fake.setCompose(chosen, { services: ['web', 'db'] });
    const label = labelProject('shop');
    const snapshot = [label];

    const { merged } = await discoverDiskProjects([label], dir);

    expect(merged[0]).toBe(label);
    expect(merged[1]).toEqual({
      name: 'alpha',
      source: 'disk',
      hasContainers: false,
      identity: 'file',
      file: {
        path: chosen,
        dir,
        filename: 'compose.yml',
        projectName: 'alpha',
        configFiles: [chosen],
        services: ['web', 'db'],
        error: null,
      },
      services: ['web', 'db'],
      error: null,
      workingDir: dir,
      configFiles: [chosen],
      environmentFiles: [],
      containers: [],
      realPath: chosen,
    });
    expect([label]).toEqual(snapshot);
    expect(label).not.toHaveProperty('source');
  });

  test('scans cwd and label working_dirs, sorts disks by name and does not recurse into subdirectories', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const nested = path.join(cwd, 'nested');
    fs.mkdirSync(nested);
    const nestedFile = writeCompose(nested, { name: 'nested' });
    fake.setCompose(nestedFile, { services: ['n'] });
    const cwdFile = writeCompose(cwd, { name: 'zeta' });
    fake.setCompose(cwdFile, { services: ['z'] });
    const workFile = writeCompose(work, { name: 'alpha' });
    fake.setCompose(workFile, { services: ['a', 'b'] });

    const labels = [
      labelProject('other', { workingDir: work }),
      labelProject('rel', { workingDir: 'relative/path' }),
      labelProject('missing', { workingDir: path.join(work, 'does-not-exist') }),
      labelProject('ctrl', { workingDir: `${work}\n` }),
    ];

    const { merged } = await discoverDiskProjects(labels, cwd);
    const disks = merged.filter((project) => project.source === 'disk');
    expect(disks.map((project) => project.name)).toEqual(['alpha', 'zeta']);
    expect(disks[0].services).toEqual(['a', 'b']);
    expect(disks[0].workingDir).toBe(work);
    expect(disks[1].workingDir).toBe(cwd);
    expect(merged.slice(0, labels.length)).toEqual(labels);
    expect(
      fake.calls().filter((call) => call.args.includes('config'))
    ).toHaveLength(2);
  });

  test('returns the disk project even when a label project matches its file through a symlink; merge hides the same project', async () => {
    const fake = setupFakeDocker();
    const real = tempDir();
    const file = writeCompose(real, { name: 'alpha' });
    fake.setCompose(file, { services: ['web'] });
    const linkParent = tempDir();
    const link = path.join(linkParent, 'link');
    fs.symlinkSync(real, link, 'dir');
    const label = labelProject('alpha', {
      workingDir: link,
      configFiles: [path.join(link, 'compose.yaml')],
    });

    const { merged } = await discoverDiskProjects([label], real);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(merged[0]).toBe(label);
    expect(disks).toHaveLength(1);
    expect(disks[0]).toMatchObject({
      name: 'alpha',
      source: 'disk',
      identity: 'file',
      realPath: file,
    });
    expect(mergeProjectLists([label], disks)).toEqual([label]);
    expect(mergeProjectLists([], disks)).toEqual(disks);
  });

  test('returns the disk project even when a label matches its canonical working_dir and name', async () => {
    const fake = setupFakeDocker();
    const real = tempDir();
    const file = writeCompose(real, { name: 'alpha' });
    fake.setCompose(file, { services: ['web'] });
    const linkParent = tempDir();
    const link = path.join(linkParent, 'link');
    fs.symlinkSync(real, link, 'dir');
    const label = labelProject('alpha', { workingDir: link, configFiles: [] });

    const { merged } = await discoverDiskProjects([label], real);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(merged[0]).toBe(label);
    expect(disks).toHaveLength(1);
    expect(disks[0].name).toBe('alpha');
    expect(mergeProjectLists([label], disks)).toEqual([label]);
    expect(mergeProjectLists([], disks)).toEqual(disks);
  });

  test('returns the disk project even when a label matches its name', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'shop' });
    fake.setCompose(file, { services: ['web'] });
    const label = labelProject('shop', { workingDir: dir });

    const { merged } = await discoverDiskProjects([label], dir);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0].name).toBe('shop');
    expect(mergeProjectLists([label], disks)).toEqual([label]);
    expect(mergeProjectLists([], disks)).toEqual(disks);
  });

  test('scans remembered working_dirs when labels have disappeared', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const work = tempDir();
    const file = writeCompose(work, { name: 'alpha' });
    fake.setCompose(file, { services: ['web'] });
    const remembered = [
      {
        name: 'alpha',
        workingDir: work,
        configFiles: [file],
        environmentFiles: [],
      },
    ];

    const { merged } = await discoverDiskProjects([], cwd, remembered);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0].name).toBe('alpha');
    expect(disks[0].workingDir).toBe(work);
    expect(disks[0].identity).toBe('label');
    expect(disks[0].configFiles).toEqual([file]);
    expect(disks[0].environmentFiles).toEqual([]);
    expect(disks[0].file).toEqual({
      path: file,
      dir: work,
      filename: 'compose.yaml',
      projectName: 'alpha',
      configFiles: [file],
      services: ['web'],
      error: null,
    });
  });

  test('default disk projects include the auto-detected override and probe both files in one call', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const main = writeCompose(dir, { name: 'webproj' });
    const override = writeCompose(dir, {
      filename: 'compose.override.yaml',
      name: 'ignored',
      content: 'services:\n  extra:\n    image: redis\n',
    });
    fake.setCompose(main, { services: ['web', 'extra'] });
    const snapshot = [main, override];

    const { merged } = await discoverDiskProjects([], dir);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0]).toMatchObject({
      name: 'webproj',
      source: 'disk',
      identity: 'file',
      workingDir: dir,
      configFiles: [main, override],
      services: ['web', 'extra'],
      error: null,
      containers: [],
      file: {
        path: main,
        dir,
        filename: 'compose.yaml',
        projectName: 'webproj',
        configFiles: snapshot,
        services: ['web', 'extra'],
        error: null,
      },
    });
    const configCalls = fake
      .calls()
      .filter((call) => call.args.includes('config'));
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].args).toEqual([
      'compose',
      '-f',
      main,
      '-f',
      override,
      'config',
      '--format',
      'json',
    ]);
  });

  test('emits a remembered identity with a custom config filename and its full identity', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const dir = tempDir();
    const file = writeCompose(dir, {
      filename: 'docker-compose.dev.yml',
      name: 'ignored',
      content: 'services:\n  web:\n    image: nginx\n',
    });
    const env = path.join(dir, '.env.dev');
    fs.writeFileSync(env, 'A=1\n');
    fake.setCompose(file, { services: ['web', 'extra'] });
    const remembered = [
      {
        name: 'devproj',
        workingDir: dir,
        configFiles: [file],
        environmentFiles: [env],
      },
    ];

    const { merged } = await discoverDiskProjects([], cwd, remembered);

    expect(merged).toEqual([
      {
        name: 'devproj',
        source: 'disk',
        hasContainers: false,
        identity: 'label',
        file: {
          path: file,
          dir,
          filename: 'docker-compose.dev.yml',
          projectName: 'devproj',
          configFiles: [file],
          services: ['web', 'extra'],
          error: null,
        },
        services: ['web', 'extra'],
        error: null,
        workingDir: dir,
        configFiles: [file],
        environmentFiles: [env],
        containers: [],
        realPath: file,
      },
    ]);
    const configCalls = fake
      .calls()
      .filter((call) => call.args.includes('config'));
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].args).toEqual([
      'compose',
      '-f',
      file,
      '--env-file',
      env,
      'config',
      '--format',
      'json',
    ]);
    expect(configCalls[0].cwd).toBe(dir);
  });

  test('probes a remembered identity once with all config and env files in order', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const dir = tempDir();
    const file1 = writeCompose(dir, {
      filename: 'docker-compose.dev.yml',
      name: 'ignored',
      content: 'services:\n  web:\n    image: nginx\n',
    });
    const file2 = writeCompose(dir, {
      filename: 'docker-compose.dev.override.yml',
      name: 'ignored',
      content: 'services: {}\n',
    });
    const env1 = path.join(dir, '.env');
    const env2 = path.join(dir, '.env.local');
    fs.writeFileSync(env1, 'A=1\n');
    fs.writeFileSync(env2, 'B=2\n');
    fake.setCompose(file1, { services: ['web', 'extra'] });
    const remembered = [
      {
        name: 'devproj',
        workingDir: dir,
        configFiles: [file1, file2],
        environmentFiles: [env1, env2],
      },
    ];

    const { merged } = await discoverDiskProjects([], cwd, remembered);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0].configFiles).toEqual([file1, file2]);
    expect(disks[0].environmentFiles).toEqual([env1, env2]);
    expect(disks[0].file).toMatchObject({
      path: file1,
      dir,
      filename: 'docker-compose.dev.yml',
      projectName: 'devproj',
      configFiles: [file1, file2],
      services: ['web', 'extra'],
      error: null,
    });
    const configCalls = fake
      .calls()
      .filter((call) => call.args.includes('config'));
    expect(configCalls).toHaveLength(1);
    expect(configCalls[0].args).toEqual([
      'compose',
      '-f',
      file1,
      '-f',
      file2,
      '--env-file',
      env1,
      '--env-file',
      env2,
      'config',
      '--format',
      'json',
    ]);
  });

  test('keeps a remembered project with its config error and empty services', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const dir = tempDir();
    const file = writeCompose(dir, {
      filename: 'docker-compose.dev.yml',
      name: 'ignored',
      content: 'services:\n  web:\n    image: nginx\n',
    });
    fake.setCompose(file, {
      error: 'services.web.environment.API_KEY is required',
    });
    const remembered = [
      {
        name: 'broken',
        workingDir: dir,
        configFiles: [file],
        environmentFiles: [],
      },
    ];

    const { merged } = await discoverDiskProjects([], cwd, remembered);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0]).toMatchObject({
      name: 'broken',
      identity: 'label',
      workingDir: dir,
      configFiles: [file],
      environmentFiles: [],
      services: [],
      error: 'services.web.environment.API_KEY is required',
      file: {
        path: file,
        dir,
        filename: 'docker-compose.dev.yml',
        projectName: 'broken',
        configFiles: [file],
        services: [],
        error: 'services.web.environment.API_KEY is required',
      },
    });
  });

  test('skips invalid remembered identities and does not resurrect a default project in their directory', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'shop' });
    fake.setCompose(file, { services: ['web'] });
    const missingFile = path.join(dir, 'missing.yml');
    const missingEnv = path.join(dir, '.env.missing');
    const remembered = [
      {
        name: 'shop',
        workingDir: dir,
        configFiles: [missingFile],
        environmentFiles: [],
      },
      {
        name: 'shop2',
        workingDir: dir,
        configFiles: [file],
        environmentFiles: [missingEnv],
      },
    ];

    const { merged } = await discoverDiskProjects([], cwd, remembered);

    expect(merged.filter((project) => project.source === 'disk')).toEqual([]);
    expect(
      fake.calls().filter((call) => call.args.includes('config'))
    ).toHaveLength(0);
  });

  test('emits two remembered identities that share one config file with different names', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const dir = tempDir();
    const file = writeCompose(dir, {
      filename: 'docker-compose.shared.yml',
      name: 'ignored',
      content: 'services:\n  web:\n    image: nginx\n',
    });
    fake.setCompose(file, { services: ['web'] });
    const remembered = [
      { name: 'a', workingDir: dir, configFiles: [file], environmentFiles: [] },
      { name: 'b', workingDir: dir, configFiles: [file], environmentFiles: [] },
    ];

    const { merged } = await discoverDiskProjects([], cwd, remembered);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks.map((project) => project.name)).toEqual(['a', 'b']);
    expect(disks[0]).toMatchObject({
      name: 'a',
      source: 'disk',
      identity: 'label',
      hasContainers: false,
      workingDir: dir,
      configFiles: [file],
      environmentFiles: [],
      containers: [],
      services: ['web'],
      error: null,
      file: {
        path: file,
        dir,
        filename: 'docker-compose.shared.yml',
        projectName: 'a',
        configFiles: [file],
        services: ['web'],
        error: null,
      },
    });
    expect(disks[1]).toMatchObject({
      name: 'b',
      source: 'disk',
      identity: 'label',
      workingDir: dir,
      configFiles: [file],
      services: ['web'],
      file: {
        filename: 'docker-compose.shared.yml',
        projectName: 'b',
        configFiles: [file],
      },
    });
  });

  test('keeps both override config files for a remembered project hidden by its label and shown after it disappears', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const dir = tempDir();
    const main = writeCompose(dir, { name: 'shop' });
    const override = writeCompose(dir, {
      filename: 'compose.override.yaml',
      name: 'ignored',
      content: 'services:\n  extra:\n    image: redis\n',
    });
    fake.setCompose(main, { services: ['web', 'extra'] });
    const label = labelProject('shop', {
      workingDir: dir,
      configFiles: [main, override],
    });
    const remembered = [
      {
        name: 'shop',
        workingDir: dir,
        configFiles: [main, override],
        environmentFiles: [],
      },
    ];

    const { merged } = await discoverDiskProjects([label], cwd, remembered);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0]).toMatchObject({
      name: 'shop',
      identity: 'label',
      workingDir: dir,
      configFiles: [main, override],
      environmentFiles: [],
      services: ['web', 'extra'],
      file: {
        path: main,
        dir,
        filename: 'compose.yaml',
        projectName: 'shop',
        configFiles: [main, override],
        services: ['web', 'extra'],
        error: null,
      },
    });
    expect(mergeProjectLists([label], disks, remembered)).toEqual([label]);
    const shown = mergeProjectLists([], disks, remembered);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      name: 'shop',
      identity: 'label',
      configFiles: [main, override],
      environmentFiles: [],
    });
    const labelPlan = planComposeAction(label, 'up');
    expect(labelPlan.ok).toBe(true);
    expect(labelPlan.steps[0].spawnArgs.slice(0, 5)).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      main,
    ]);
    expect(labelPlan.steps[0].spawnArgs.slice(5, 7)).toEqual(['-f', override]);
  });

  test('does not mutate remembered projects and ignores invalid remembered dirs', async () => {
    const fake = setupFakeDocker();
    const cwd = tempDir();
    const file = writeCompose(cwd, { name: 'alpha' });
    fake.setCompose(file, { services: ['web'] });
    const remembered = [
      {
        name: 'ctrl',
        workingDir: `${cwd}\n`,
        configFiles: [],
        environmentFiles: [],
      },
      {
        name: 'relative',
        workingDir: 'relative/path',
        configFiles: [],
        environmentFiles: [],
      },
    ];
    const snapshot = JSON.parse(JSON.stringify(remembered));

    const { merged } = await discoverDiskProjects([], cwd, remembered);

    expect(merged.filter((project) => project.source === 'disk')).toHaveLength(
      1
    );
    expect(remembered).toEqual(snapshot);
  });

  test('deduplicates directories by realpath so a symlinked working_dir is scanned once', async () => {
    const fake = setupFakeDocker();
    const real = tempDir();
    const file = writeCompose(real, { name: 'alpha' });
    fake.setCompose(file, { services: ['web'] });
    const linkParent = tempDir();
    const link = path.join(linkParent, 'link');
    fs.symlinkSync(real, link, 'dir');
    const label = labelProject('other', { workingDir: link, configFiles: [] });

    const { merged } = await discoverDiskProjects([label], real);
    const disks = merged.filter((project) => project.source === 'disk');

    expect(disks).toHaveLength(1);
    expect(disks[0].name).toBe('alpha');
    expect(
      fake.calls().filter((call) => call.args.includes('config'))
    ).toHaveLength(1);
  });

  test('keeps a broken compose project with its error and empty services', async () => {
    const fake = setupFakeDocker();
    const dir = tempDir();
    const file = writeCompose(dir, { name: 'broken' });
    fake.setCompose(file, {
      error: 'services.web.environment.API_KEY is required',
    });

    const { merged } = await discoverDiskProjects([], dir);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      name: 'broken',
      source: 'disk',
      hasContainers: false,
      identity: 'file',
      services: [],
      error: 'services.web.environment.API_KEY is required',
      workingDir: dir,
      configFiles: [file],
      environmentFiles: [],
      containers: [],
      realPath: file,
    });
  });

  test('handles invalid inputs without throwing', async () => {
    const label = labelProject('shop');
    await expect(discoverDiskProjects(null, '')).resolves.toEqual({
      merged: [],
    });
    await expect(discoverDiskProjects('nope', null)).resolves.toEqual({
      merged: [],
    });
    await expect(discoverDiskProjects(undefined, undefined)).resolves.toEqual({
      merged: [],
    });
    await expect(discoverDiskProjects([label], '')).resolves.toEqual({
      merged: [label],
    });
  });
});

describe('mergeProjectLists', () => {
  const label = (name, extra = {}) => labelProject(name, extra);
  const disk = (name, extra = {}) => ({
    name,
    source: 'disk',
    hasContainers: false,
    file: {
      path: `/srv/${name}/compose.yaml`,
      dir: `/srv/${name}`,
      filename: 'compose.yaml',
      projectName: name,
      services: [],
      error: null,
    },
    services: [],
    error: null,
    workingDir: `/srv/${name}`,
    configFiles: [`/srv/${name}/compose.yaml`],
    environmentFiles: [],
    containers: [],
    realPath: `/srv/${name}/compose.yaml`,
    ...extra,
  });

  test('keeps label projects followed by non-matching disk projects', () => {
    const first = label('shop');
    const second = label('blog');
    const diskA = disk('alpha');
    const diskB = disk('beta');
    expect(mergeProjectLists([first, second], [diskB, diskA])).toEqual([
      first,
      second,
      diskB,
      diskA,
    ]);
  });

  test('filters disk projects that match a label by name', () => {
    const shop = label('shop');
    const other = disk('other');
    expect(mergeProjectLists([shop], [disk(shop.name), other])).toEqual([
      shop,
      other,
    ]);
  });

  test('filters disk projects that share a label name and canonical path', () => {
    const shop = label('shop', {
      configFiles: ['/srv/shop/compose.yaml'],
    });
    const sameName = disk('shop', {
      realPath: '/srv/other/compose.yaml',
      file: { path: '/srv/shop/./compose.yaml' },
    });
    const kept = disk('kept');
    expect(mergeProjectLists([shop], [sameName, kept])).toEqual([shop, kept]);
  });

  test('does not hide a disk project only because a differently named label shares its config file', () => {
    const sharedFile = '/srv/shared/docker-compose.shared.yml';
    const labelB = label('b', {
      workingDir: '/srv/shared',
      configFiles: [sharedFile],
    });
    const diskA = disk('a', {
      identity: 'label',
      workingDir: '/srv/shared',
      configFiles: [sharedFile],
      realPath: sharedFile,
      file: {
        path: sharedFile,
        dir: '/srv/shared',
        filename: 'docker-compose.shared.yml',
        projectName: 'a',
        configFiles: [sharedFile],
        services: ['web'],
        error: null,
      },
    });
    expect(mergeProjectLists([labelB], [diskA])).toEqual([labelB, diskA]);
  });

  test('hides each disk project only while a label with the same name exists', () => {
    const sharedFile = '/srv/shared/docker-compose.shared.yml';
    const makeSharedDisk = (name) =>
      disk(name, {
        identity: 'label',
        workingDir: '/srv/shared',
        configFiles: [sharedFile],
        realPath: sharedFile,
        file: {
          path: sharedFile,
          dir: '/srv/shared',
          filename: 'docker-compose.shared.yml',
          projectName: name,
          configFiles: [sharedFile],
          services: ['web'],
          error: null,
        },
      });
    const labelA = label('a', {
      workingDir: '/srv/shared',
      configFiles: [sharedFile],
    });
    const labelB = label('b', {
      workingDir: '/srv/shared',
      configFiles: [sharedFile],
    });
    const diskA = makeSharedDisk('a');
    const diskB = makeSharedDisk('b');

    expect(mergeProjectLists([labelA, labelB], [diskA, diskB])).toEqual([
      labelA,
      labelB,
    ]);
    expect(mergeProjectLists([labelB], [diskA, diskB])).toEqual([
      labelB,
      diskA,
    ]);
    expect(mergeProjectLists([], [diskA, diskB])).toEqual([diskA, diskB]);
  });

  test('keeps the first disk project when names repeat', () => {
    const first = disk('dup', { realPath: '/srv/a/compose.yaml' });
    const second = disk('dup', { realPath: '/srv/b/compose.yaml' });
    expect(mergeProjectLists([], [first, second])).toEqual([first]);
  });

  test('hides a disk project matched through a symlinked label config file until labels disappear', () => {
    const real = tempDir();
    const file = writeCompose(real, { name: 'alpha' });
    const linkParent = tempDir();
    const link = path.join(linkParent, 'link');
    fs.symlinkSync(real, link, 'dir');
    const shop = label('alpha', {
      workingDir: link,
      configFiles: [path.join(link, 'compose.yaml')],
    });
    const diskProject = disk('alpha', {
      realPath: file,
      file: {
        path: file,
        dir: real,
        filename: 'compose.yaml',
        projectName: 'alpha',
        services: ['web'],
        error: null,
      },
    });

    expect(mergeProjectLists([shop], [diskProject])).toEqual([shop]);
    expect(mergeProjectLists([], [diskProject])).toEqual([diskProject]);
  });

  test('hides a disk project matched by canonical working_dir and name through a symlink', () => {
    const real = tempDir();
    const linkParent = tempDir();
    const link = path.join(linkParent, 'link');
    fs.symlinkSync(real, link, 'dir');
    const shop = label('alpha', { workingDir: link, configFiles: [] });
    const diskProject = disk('alpha', {
      realPath: path.join(real, 'compose.yaml'),
      workingDir: real,
      file: {
        path: path.join(real, 'compose.yaml'),
        dir: real,
        filename: 'compose.yaml',
        projectName: 'alpha',
        services: [],
        error: null,
      },
    });

    expect(mergeProjectLists([shop], [diskProject])).toEqual([shop]);
    expect(mergeProjectLists([], [diskProject])).toEqual([diskProject]);
  });

  test('enriches a disk project from a remembered identity matched by canonical config path', () => {
    const work = tempDir();
    const file1 = writeCompose(work, { filename: 'compose.yaml', name: 'shop' });
    const file2 = path.join(work, 'compose.override.yaml');
    const env = path.join(work, '.env');
    fs.writeFileSync(file2, 'services: {}\n');
    fs.writeFileSync(env, 'A=1\n');
    const diskProject = disk('raw-file-name', {
      realPath: file1,
      workingDir: work,
      configFiles: [file1],
      environmentFiles: [],
      services: ['web', 'db'],
      file: {
        path: file1,
        dir: work,
        filename: 'compose.yaml',
        projectName: 'raw-file-name',
        services: ['web', 'db'],
        error: null,
      },
    });
    const remembered = [
      {
        name: 'shop',
        workingDir: work,
        configFiles: [file1, file2],
        environmentFiles: [env],
      },
    ];
    const diskSnapshot = JSON.parse(JSON.stringify(diskProject));
    const rememberedSnapshot = JSON.parse(JSON.stringify(remembered));

    const merged = mergeProjectLists([], [diskProject], remembered);

    expect(merged).toEqual([
      {
        name: 'shop',
        source: 'disk',
        hasContainers: false,
        identity: 'label',
        file: diskProject.file,
        services: ['web', 'db'],
        error: null,
        workingDir: work,
        configFiles: [file1, file2],
        environmentFiles: [env],
        containers: [],
        realPath: file1,
      },
    ]);
    expect(diskProject).toEqual(diskSnapshot);
    expect(remembered).toEqual(rememberedSnapshot);
  });

  test('enriches a disk project from a remembered identity matched by working_dir and name', () => {
    const work = tempDir();
    const file = writeCompose(work, { name: 'alpha' });
    const diskProject = disk('alpha', {
      realPath: file,
      workingDir: work,
      configFiles: [file],
      file: {
        path: file,
        dir: work,
        filename: 'compose.yaml',
        projectName: 'alpha',
        services: ['web'],
        error: null,
      },
    });
    const remembered = [
      {
        name: 'alpha',
        workingDir: work,
        configFiles: [],
        environmentFiles: [],
      },
    ];

    const merged = mergeProjectLists([], [diskProject], remembered);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      name: 'alpha',
      source: 'disk',
      identity: 'label',
      workingDir: work,
      configFiles: [],
      environmentFiles: [],
      realPath: file,
    });
  });

  test('hides an enriched remembered disk project while its label is still present', () => {
    const work = tempDir();
    const file = writeCompose(work, { name: 'shop' });
    const env = path.join(work, '.env');
    fs.writeFileSync(env, 'A=1\n');
    const shop = label('shop', {
      workingDir: work,
      configFiles: [file],
      environmentFiles: [env],
    });
    const diskProject = disk('raw-file-name', {
      realPath: file,
      workingDir: work,
      configFiles: [file],
      file: {
        path: file,
        dir: work,
        filename: 'compose.yaml',
        projectName: 'raw-file-name',
        services: ['web'],
        error: null,
      },
    });
    const remembered = [
      {
        name: 'shop',
        workingDir: work,
        configFiles: [file],
        environmentFiles: [env],
      },
    ];

    expect(mergeProjectLists([shop], [diskProject], remembered)).toEqual([
      shop,
    ]);
  });

  test('handles invalid inputs without throwing or mutating', () => {
    const shop = label('shop');
    const alpha = disk('alpha');
    expect(mergeProjectLists(null, null)).toEqual([]);
    expect(mergeProjectLists('nope', 'nope')).toEqual([]);
    expect(mergeProjectLists([shop], null)).toEqual([shop]);
    expect(mergeProjectLists(null, [alpha])).toEqual([alpha]);
    expect(mergeProjectLists([null, shop], [undefined, alpha])).toEqual([
      shop,
      alpha,
    ]);
    const labelList = [shop];
    const diskList = [alpha];
    mergeProjectLists(labelList, diskList);
    expect(labelList).toEqual([shop]);
    expect(diskList).toEqual([alpha]);
    expect(mergeProjectLists(null, null, null)).toEqual([]);
    expect(mergeProjectLists([shop], [alpha], 'nope')).toEqual([shop, alpha]);
  });
});

describe('raw label security', () => {
  function rawFixture() {
    const dir = tempDir();
    const file = path.join(dir, 'compose.yaml');
    const env = path.join(dir, '.env');
    fs.writeFileSync(file, 'services: {}\n');
    fs.writeFileSync(env, 'A=1\n');
    return { dir, file, env };
  }

  test('a control-character project name stays raw, is rejected and never collides with a valid project', () => {
    const { dir, file, env } = rawFixture();
    const extra = {
      [LABEL.workingDir]: dir,
      [LABEL.configFiles]: file,
      [LABEL.environmentFile]: env,
    };
    const spoof = makeContainer(
      'spoof',
      'spoof-1',
      'running',
      labels('\x1b[31mshop\x1b[0m', 'api', extra)
    );
    const real = makeContainer(
      'real',
      'real-1',
      'running',
      labels('shop', 'api', extra)
    );

    const { projects } = groupByProject([spoof, real]);
    expect(projects.map((project) => project.name)).toEqual([
      '\x1b[31mshop\x1b[0m',
      'shop',
    ]);
    const spoofProject = projects.find(
      (project) => project.name === '\x1b[31mshop\x1b[0m'
    );
    const realProject = projects.find((project) => project.name === 'shop');

    expect(resolveComposeTarget(spoofProject)).toMatchObject({
      ok: false,
      reason: 'invalid-name',
    });
    expect(planComposeAction(spoofProject, 'up')).toEqual({
      ok: false,
      reason: 'invalid-name',
    });
    expect(resolveComposeTarget(realProject)).toMatchObject({
      ok: true,
      source: 'label',
      projectName: 'shop',
      workingDir: dir,
      configFiles: [file],
      envFiles: [env],
    });
  });

  test('raw config and environment paths with control characters are rejected', () => {
    const { dir, file, env } = rawFixture();
    const badConfig = makeContainer(
      'bad-config',
      'bad-config-1',
      'running',
      labels('shop', 'api', {
        [LABEL.workingDir]: dir,
        [LABEL.configFiles]: `${file}\x1b[31m`,
      })
    );
    const badEnv = makeContainer(
      'bad-env',
      'bad-env-1',
      'running',
      labels('shop', 'api', {
        [LABEL.workingDir]: dir,
        [LABEL.configFiles]: file,
        [LABEL.environmentFile]: `${env}\n`,
      })
    );

    expect(
      resolveComposeTarget(groupByProject([badConfig]).projects[0])
    ).toMatchObject({ ok: false, reason: 'invalid-config-file' });
    expect(
      resolveComposeTarget(groupByProject([badEnv]).projects[0])
    ).toMatchObject({ ok: false, reason: 'invalid-env-file' });
  });

  test('valid raw labels are accepted and execute with the raw identity', () => {
    const { dir, file, env } = rawFixture();
    const container = makeContainer(
      'valid',
      'valid-1',
      'running',
      labels('shop', 'api', {
        [LABEL.workingDir]: dir,
        [LABEL.configFiles]: file,
        [LABEL.environmentFile]: env,
      })
    );
    const project = groupByProject([container]).projects[0];
    const plan = planComposeAction(project, 'up');

    expect(plan.ok).toBe(true);
    expect(plan.steps[0].spawnArgs).toEqual([
      'compose',
      '-p',
      'shop',
      '-f',
      file,
      '--env-file',
      env,
      'up',
      '-d',
    ]);
    expect(plan.steps[0].cwd).toBe(dir);
  });

  test('display helpers keep sanitizing service names from raw labels', () => {
    const container = makeContainer(
      'display',
      'display-1',
      'running',
      labels('shop', '\x1b[31mweb\x1b[0m')
    );
    expect(serviceNameOf(container)).toBe('web');
  });
});
