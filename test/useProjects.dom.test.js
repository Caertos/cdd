/**
 * @jest-environment jsdom
 */
import { renderHook, act } from '@testing-library/react';
import { useProjects } from '../src/hooks/useProjects.js';
import { STRINGS } from '../src/helpers/strings.js';

const LABEL = {
  project: 'com.docker.compose.project',
  service: 'com.docker.compose.service',
};

const composeLabels = (project, service) => ({
  [LABEL.project]: project,
  [LABEL.service]: service,
});

const makeContainer = (id, name, state, project, service) => ({
  id,
  name,
  state,
  labels: project ? composeLabels(project, service) : {},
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
  renderHook((props) => useProjects(props.containers, props.health), {
    initialProps,
  });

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
      ['collapsed', 'loose', 'projects', 'rows', 'summaries', 'toggle'].sort()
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
