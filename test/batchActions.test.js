/**
 * @jest-environment node
 */
import { jest } from '@jest/globals';
import {
  isActionable,
  filterActionable,
  applyToContainers,
} from '../src/helpers/batchActions.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const THREE = [
  { id: '1', name: 'a' },
  { id: '2', name: 'b' },
  { id: '3', name: 'c' },
];

describe('applyToContainers', () => {
  test('runs actions sequentially and resolves with ok ids in order', async () => {
    const calls = [];
    const resolvers = [];
    const actionFn = (id) => {
      calls.push(id);
      return new Promise((resolve) => resolvers.push(resolve));
    };

    const promise = applyToContainers(THREE, actionFn, {});
    expect(calls).toEqual(['1']);

    resolvers[0]();
    await flush();
    expect(calls).toEqual(['1', '2']);

    resolvers[1]();
    await flush();
    expect(calls).toEqual(['1', '2', '3']);

    resolvers[2]();
    await expect(promise).resolves.toEqual({
      ok: ['1', '2', '3'],
      failed: [],
    });
  });

  test('isolates a rejection in the middle and still attempts the rest', async () => {
    const attempted = [];
    const actionFn = async (id) => {
      attempted.push(id);
      if (id === '2') throw new Error('boom');
    };

    const result = await applyToContainers(THREE, actionFn, {});

    expect(attempted).toEqual(['1', '2', '3']);
    expect(result).toEqual({
      ok: ['1', '3'],
      failed: [{ name: 'b', error: 'boom' }],
    });
  });

  test('isolates a synchronous throw in actionFn', async () => {
    const attempted = [];
    const actionFn = (id) => {
      attempted.push(id);
      if (id === '2') throw new Error('sync boom');
    };

    const result = await applyToContainers(THREE, actionFn, {});

    expect(attempted).toEqual(['1', '2', '3']);
    expect(result).toEqual({
      ok: ['1', '3'],
      failed: [{ name: 'b', error: 'sync boom' }],
    });
  });

  test('reports progress with exact values before each attempt', async () => {
    const events = [];
    const actionFn = (id) => {
      events.push(['action', id]);
      return Promise.resolve();
    };
    const onProgress = (done, total, current) => {
      events.push(['progress', done, total, current]);
    };

    await applyToContainers(THREE, actionFn, { onProgress });

    expect(events).toEqual([
      ['progress', 0, 3, 'a'],
      ['action', '1'],
      ['progress', 1, 3, 'b'],
      ['action', '2'],
      ['progress', 2, 3, 'c'],
      ['action', '3'],
    ]);
  });

  test('handles empty and non-array inputs without progress calls', async () => {
    const onProgress = jest.fn();
    const actionFn = jest.fn(async () => {});

    for (const input of [[], null, undefined, 'nope', 42, {}]) {
      const result = await applyToContainers(input, actionFn, { onProgress });
      expect(result).toEqual({ ok: [], failed: [] });
    }
    expect(actionFn).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  test('works when handlers are omitted', async () => {
    const actionFn = async () => {};
    const result = await applyToContainers(THREE, actionFn);
    expect(result).toEqual({ ok: ['1', '2', '3'], failed: [] });
  });

  test('stringifies non-Error rejections', async () => {
    const containers = [
      { id: '1', name: 'a' },
      { id: '2', name: 'b' },
      { id: '3', name: 'c' },
      { id: '4', name: 'd' },
    ];
    const actionFn = (id) => {
      if (id === '1') return Promise.reject('plain');
      if (id === '2') return Promise.reject(undefined);
      if (id === '3') return Promise.reject(42);
      return Promise.resolve();
    };

    const result = await applyToContainers(containers, actionFn, {});

    expect(result).toEqual({
      ok: ['4'],
      failed: [
        { name: 'a', error: 'plain' },
        { name: 'b', error: '' },
        { name: 'c', error: '42' },
      ],
    });
  });

  test('uses empty string for non-string container names in failures', async () => {
    const containers = [
      { id: '1', name: 123 },
      { id: '2' },
    ];
    const actionFn = async () => {
      throw new Error('nope');
    };
    const progress = [];

    const result = await applyToContainers(containers, actionFn, {
      onProgress: (done, total, current) => progress.push([done, total, current]),
    });

    expect(progress).toEqual([
      [0, 2, ''],
      [1, 2, ''],
    ]);
    expect(result).toEqual({
      ok: [],
      failed: [
        { name: '', error: 'nope' },
        { name: '', error: 'nope' },
      ],
    });
  });
});

describe('isActionable', () => {
  const STATES = [
    'running',
    'exited',
    'paused',
    'restarting',
    'created',
    'stopped',
    'dead',
  ];

  const EXPECTED = {
    start: {
      running: false,
      exited: true,
      paused: false,
      restarting: false,
      created: true,
      stopped: true,
      dead: true,
    },
    stop: {
      running: true,
      exited: false,
      paused: true,
      restarting: true,
      created: false,
      stopped: false,
      dead: false,
    },
    restart: {
      running: true,
      exited: false,
      paused: false,
      restarting: true,
      created: false,
      stopped: false,
      dead: false,
    },
  };

  test.each(['start', 'stop', 'restart'])(
    '%s across container states',
    (action) => {
      for (const state of STATES) {
        expect(isActionable({ state }, action)).toBe(EXPECTED[action][state]);
      }
    }
  );

  test.each([
    [{ status: 'Up 2 minutes' }, 'running'],
    [{ status: 'running' }, 'running'],
    [{ status: 'Exited (0) 2 minutes ago' }, 'exited'],
    [{ status: 'exited' }, 'exited'],
    [{ status: 'Created' }, 'created'],
    [{ status: 'Paused' }, 'paused'],
    [{ status: 'Restarting' }, 'restarting'],
  ])('derives state from status %p → %s', (container, state) => {
    for (const action of ['start', 'stop', 'restart']) {
      expect(isActionable(container, action)).toBe(
        isActionable({ state }, action)
      );
    }
  });

  test('prefers non-empty state over status', () => {
    const container = { state: 'exited', status: 'Up 2 minutes' };
    expect(isActionable(container, 'start')).toBe(true);
    expect(isActionable(container, 'stop')).toBe(false);
    expect(isActionable(container, 'restart')).toBe(false);
  });

  test('falls back to status when state is empty or not a string', () => {
    expect(isActionable({ state: '', status: 'Up 2 minutes' }, 'stop')).toBe(
      true
    );
    expect(isActionable({ state: 5, status: 'running' }, 'restart')).toBe(true);
  });

  test('unknown or missing status is treated as an unknown stopped state', () => {
    expect(isActionable({ status: 'weird' }, 'start')).toBe(true);
    expect(isActionable({ status: 'weird' }, 'stop')).toBe(false);
    expect(isActionable({}, 'start')).toBe(true);
    expect(isActionable({}, 'stop')).toBe(false);
    expect(isActionable({}, 'restart')).toBe(false);
  });

  test.each([['remove'], ['START'], [''], [null], [undefined]])(
    'invalid action %p returns false',
    (action) => {
      expect(isActionable({ state: 'running' }, action)).toBe(false);
      expect(isActionable({ state: 'exited' }, action)).toBe(false);
    }
  );

  test.each([null, undefined, 'running', 42])(
    'non-object container %p is handled safely',
    (container) => {
      expect(isActionable(container, 'start')).toBe(true);
      expect(isActionable(container, 'stop')).toBe(false);
      expect(isActionable(container, 'restart')).toBe(false);
    }
  );
});

describe('filterActionable', () => {
  const CONTAINERS = [
    { id: '1', name: 'run', state: 'running' },
    { id: '2', name: 'exit', state: 'exited' },
    { id: '3', name: 'pause', state: 'paused' },
    { id: '4', name: 'restart', state: 'restarting' },
    { id: '5', name: 'created', state: 'created' },
    { id: '6', name: 'stopped', state: 'stopped' },
    { id: '7', name: 'dead', state: 'dead' },
    { id: '8', name: 'up', status: 'Up 2 minutes' },
  ];

  test('filters start candidates preserving order', () => {
    expect(filterActionable(CONTAINERS, 'start').map((c) => c.id)).toEqual([
      '2',
      '5',
      '6',
      '7',
    ]);
  });

  test('filters stop candidates preserving order', () => {
    expect(filterActionable(CONTAINERS, 'stop').map((c) => c.id)).toEqual([
      '1',
      '3',
      '4',
      '8',
    ]);
  });

  test('filters restart candidates preserving order', () => {
    expect(filterActionable(CONTAINERS, 'restart').map((c) => c.id)).toEqual([
      '1',
      '4',
      '8',
    ]);
  });

  test('invalid action returns an empty array', () => {
    expect(filterActionable(CONTAINERS, 'remove')).toEqual([]);
    expect(filterActionable(CONTAINERS, undefined)).toEqual([]);
  });

  test('non-array input returns an empty array', () => {
    expect(filterActionable(null, 'start')).toEqual([]);
    expect(filterActionable(undefined, 'start')).toEqual([]);
    expect(filterActionable({}, 'start')).toEqual([]);
  });

  test('returns a new array and does not mutate the input', () => {
    const snapshot = CONTAINERS.slice();
    const result = filterActionable(CONTAINERS, 'start');

    expect(result).not.toBe(CONTAINERS);
    expect(CONTAINERS).toEqual(snapshot);
    expect(CONTAINERS).toHaveLength(8);

    result.pop();
    expect(CONTAINERS).toHaveLength(8);
  });

  test('handles null and non-object entries safely', () => {
    const mixed = [null, CONTAINERS[0], undefined, CONTAINERS[1], 42];
    const started = filterActionable(mixed, 'start');
    expect(started).toEqual([null, undefined, CONTAINERS[1], 42]);

    const stopped = filterActionable(mixed, 'stop');
    expect(stopped).toEqual([CONTAINERS[0]]);
  });
});
