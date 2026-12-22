/**
 * @jest-environment node
 */
import { STRINGS } from '../src/helpers/strings.js';

/** Collect [path, value] for every leaf of a nested object. */
function leaves(obj, prefix = '') {
  return Object.entries(obj).flatMap(([key, value]) => {
    const p = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) return leaves(value, p);
    return [[p, value]];
  });
}

const ALL = leaves(STRINGS);

describe('STRINGS', () => {
  test('has leaves to check', () => {
    expect(ALL.length).toBeGreaterThan(50);
  });

  test.each(ALL.filter(([, v]) => typeof v === 'string'))('%s is a non-empty string', (_, v) => {
    expect(v.trim()).not.toBe('');
  });

  test.each(ALL.filter(([, v]) => Array.isArray(v)))('%s is a list of non-empty strings', (_, v) => {
    expect(v.length).toBeGreaterThan(0);
    for (const item of v) expect(typeof item === 'string' && item.trim() !== '').toBe(true);
  });

  test('every leaf is a string, a string list or a function', () => {
    const odd = ALL.filter(
      ([, v]) => typeof v !== 'string' && typeof v !== 'function' && !Array.isArray(v)
    );
    expect(odd).toEqual([]);
  });
});

describe('STRINGS — functions', () => {
  test('containerFound pluralizes', () => {
    expect(STRINGS.containerFound(0)).toBe('0 containers found');
    expect(STRINGS.containerFound(1)).toBe('1 container found');
    expect(STRINGS.containerFound(2)).toBe('2 containers found');
  });

  test('logsTitle interpolates the name and falls back to "Container"', () => {
    expect(STRINGS.logsTitle('web')).toBe('web logs, press ESC to exit');
    expect(STRINGS.logsTitle(undefined)).toBe('Container logs, press ESC to exit');
  });

  test('connection.retrying interpolates the seconds', () => {
    expect(STRINGS.connection.retrying(5)).toBe('Retrying in 5 s...');
  });

  test('wizard.stepOf interpolates step and total', () => {
    expect(STRINGS.wizard.stepOf(2, 5)).toBe('Step 2 of 5');
  });
});

describe('STRINGS — projects batch failure list', () => {
  test('a single failure shows the name with its reason in parentheses', () => {
    expect(
      STRINGS.projects.batch.failureList([
        { name: 'db', reason: 'port is already allocated' },
      ])
    ).toBe('db (port is already allocated)');
  });

  test('a failure without a reason omits the parentheses', () => {
    expect(
      STRINGS.projects.batch.failureList([{ name: 'db', reason: '' }])
    ).toBe('db');
    expect(STRINGS.projects.batch.failureList([{ name: 'db' }])).toBe('db');
  });

  test('shows at most three names and appends +N more', () => {
    const failures = ['a', 'b', 'c', 'd'].map((name) => ({
      name,
      reason: '',
    }));
    expect(STRINGS.projects.batch.failureList(failures)).toBe(
      'a, b, c, +1 more'
    );
  });

  test('eight failures keep the first reason, three names and +5 more', () => {
    const failures = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name) => ({
      name,
      reason: 'port is already allocated',
    }));
    expect(STRINGS.projects.batch.failureList(failures)).toBe(
      'a (port is already allocated), b, c, +5 more'
    );
  });

  test('completedWithFailures stays within 80 columns for eight failures', () => {
    const failures = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((name) => ({
      name,
      reason: 'port is already allocated',
    }));
    const message = STRINGS.projects.batch.completedWithFailures(
      'Started',
      0,
      8,
      STRINGS.projects.batch.failureList(failures)
    );
    expect(message).toBe(
      'Started 0 of 8. Failed: a (port is already allocated), b, c, +5 more.'
    );
    expect(message.length).toBeLessThanOrEqual(80);
    expect(message).toContain('+5 more');
    expect(message).not.toMatch(/TASK-\d+/i);
  });

  test('completed success wording keeps the word containers', () => {
    expect(STRINGS.projects.batch.completed('Started', 2, 3)).toBe(
      'Started 2 of 3 containers.'
    );
  });
});

describe('STRINGS — connection hints', () => {
  test.each(['notRunning', 'permission', 'timeout', 'unknown'])(
    '%s has hints for linux, darwin and win32',
    (kind) => {
      expect(Object.keys(STRINGS.connection[kind].hints).sort()).toEqual([
        'darwin',
        'linux',
        'win32',
      ]);
    }
  );
});
