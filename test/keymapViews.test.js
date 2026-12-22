/**
 * @jest-environment jsdom
 */
import {
  getActiveContext,
  getBindings,
  resolveKey,
  keyNameOf,
  KEYMAP,
} from '../src/helpers/keymap.js';
import { STRINGS } from '../src/helpers/strings.js';

const VIEW_CONTEXTS = ['list', 'projects', 'images'];

const PROJECT_BINDING_IDS = [
  'container.start',
  'container.stop',
  'container.restart',
  'project.compose.up',
  'project.compose.down',
  'project.compose.restart',
  'project.compose.rebuild',
  'project.toggle',
  'container.logs',
  'nav.up',
  'nav.down',
];

const ALL_PROJECT_FLAGS = {
  projectHasSelection: true,
  projectHasProject: true,
  projectHasService: true,
};

describe('getActiveContext by view', () => {
  test('maps the projects and images views to their own contexts', () => {
    expect(getActiveContext({ view: 'projects' })).toBe('projects');
    expect(getActiveContext({ view: 'images' })).toBe('images');
  });

  test('keeps list for containers or no view', () => {
    expect(getActiveContext({})).toBe('list');
    expect(getActiveContext({ view: 'containers' })).toBe('list');
  });

  test('overlays still win over the view context', () => {
    expect(getActiveContext({ view: 'projects', showHelp: true })).toBe('help');
    expect(getActiveContext({ view: 'projects', isFiltering: true })).toBe(
      'filter'
    );
    expect(getActiveContext({ view: 'projects', disconnected: true })).toBe(
      'disconnected'
    );
  });
});

describe('global view bindings', () => {
  test.each(VIEW_CONTEXTS)('%s has the global bindings', (ctx) => {
    const bindings = getBindings(ctx, {});
    const ids = bindings.map((b) => b.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'view.next',
        'view.prev',
        'view.goto',
        'app.quit',
        'app.help',
      ])
    );
    expect(bindings.find((b) => b.id === 'view.goto').keys).toEqual([
      '1',
      '2',
      '3',
    ]);
  });

  test.each(VIEW_CONTEXTS)('%s resolves tab, shift+tab and 1-3', (ctx) => {
    expect(resolveKey(ctx, '', { tab: true }, {}).id).toBe('view.next');
    expect(resolveKey(ctx, '', { tab: true, shift: true }, {}).id).toBe(
      'view.prev'
    );
    expect(resolveKey(ctx, '1', {}, {}).id).toBe('view.goto');
    expect(resolveKey(ctx, '2', {}, {}).id).toBe('view.goto');
    expect(resolveKey(ctx, '3', {}, {}).id).toBe('view.goto');
    expect(resolveKey(ctx, 'q', {}, {}).id).toBe('app.quit');
    expect(resolveKey(ctx, '?', {}, {}).id).toBe('app.help');
  });

  test('list-only keys do not resolve in projects or images', () => {
    const flags = {
      ...ALL_PROJECT_FLAGS,
      hasSelection: true,
      canFix: true,
      canStop: true,
      updateStatus: 'available',
    };
    for (const ctx of ['projects', 'images']) {
      for (const key of ['c', 's', 'e', 'F', '/', 'o', 'u']) {
        expect(resolveKey(ctx, key, {}, flags)).toBeNull();
      }
    }
    expect(resolveKey('list', 'l', {}, { hasSelection: true }).id).toBe(
      'container.logs'
    );
  });

  test('images still carries only the global bindings', () => {
    const globalIds = KEYMAP.list
      .map((b) => b.id)
      .filter(
        (id) => id.startsWith('view.') || id === 'app.quit' || id === 'app.help'
      )
      .sort();
    expect(KEYMAP.images.map((b) => b.id).sort()).toEqual(globalIds);
  });

  test('projects carries the global bindings plus the project bindings', () => {
    const globalIds = KEYMAP.list
      .map((b) => b.id)
      .filter(
        (id) => id.startsWith('view.') || id === 'app.quit' || id === 'app.help'
      );
    expect(KEYMAP.projects.map((b) => b.id).sort()).toEqual(
      [...globalIds, ...PROJECT_BINDING_IDS].sort()
    );
  });

  test('the global bindings are the same objects in every context', () => {
    const listNext = KEYMAP.list.find((b) => b.id === 'view.next');
    expect(KEYMAP.projects.find((b) => b.id === 'view.next')).toBe(listNext);
    expect(KEYMAP.images.find((b) => b.id === 'view.next')).toBe(listNext);
  });
});

describe('projects context bindings', () => {
  test.each([
    ['i', {}, 'container.start', 'projectHasSelection'],
    ['p', {}, 'container.stop', 'projectHasSelection'],
    ['r', {}, 'container.restart', 'projectHasSelection'],
    ['l', {}, 'container.logs', 'projectHasService'],
  ])('%s resolves to %s only when %s is true', (input, key, id, flag) => {
    expect(resolveKey('projects', input, key, ALL_PROJECT_FLAGS).id).toBe(id);
    expect(
      resolveKey('projects', input, key, {
        ...ALL_PROJECT_FLAGS,
        [flag]: false,
      })
    ).toBeNull();
  });

  test('Enter and right toggle only when a project row is selected', () => {
    expect(resolveKey('projects', '\r', {}, ALL_PROJECT_FLAGS).id).toBe(
      'project.toggle'
    );
    expect(
      resolveKey('projects', '', { return: true }, ALL_PROJECT_FLAGS).id
    ).toBe('project.toggle');
    expect(
      resolveKey('projects', '', { rightArrow: true }, ALL_PROJECT_FLAGS).id
    ).toBe('project.toggle');
    const noProject = { ...ALL_PROJECT_FLAGS, projectHasProject: false };
    expect(resolveKey('projects', '', { return: true }, noProject)).toBeNull();
    expect(
      resolveKey('projects', '', { rightArrow: true }, noProject)
    ).toBeNull();
  });

  test('navigation arrows are always available in projects', () => {
    expect(resolveKey('projects', '', { upArrow: true }, {}).id).toBe('nav.up');
    expect(resolveKey('projects', '', { downArrow: true }, {}).id).toBe(
      'nav.down'
    );
  });

  test('project binding labels and help come from STRINGS.projects.bindings', () => {
    const expected = {
      'container.start': STRINGS.projects.bindings.start,
      'container.stop': STRINGS.projects.bindings.stop,
      'container.restart': STRINGS.projects.bindings.restart,
      'project.compose.up': STRINGS.projects.bindings.up,
      'project.compose.down': STRINGS.projects.bindings.down,
      'project.compose.restart': STRINGS.projects.bindings.composeRestart,
      'project.compose.rebuild': STRINGS.projects.bindings.rebuild,
      'project.toggle': STRINGS.projects.bindings.toggle,
      'container.logs': STRINGS.projects.bindings.logs,
    };
    const ready = { ...ALL_PROJECT_FLAGS, projectComposeReady: true };
    for (const [id, strings] of Object.entries(expected)) {
      const state =
        id === 'container.restart'
          ? { ...ALL_PROJECT_FLAGS, projectComposeReady: false }
          : ready;
      const binding = getBindings('projects', state).find((b) => b.id === id);
      expect(binding).toBeDefined();
      expect(binding.label).toBe(strings.label);
      expect(binding.help).toBe(strings.help);
    }
  });

  test('projects keys appear in getBindings with their HUD labels', () => {
    const bindings = getBindings('projects', ALL_PROJECT_FLAGS);
    const byId = Object.fromEntries(bindings.map((b) => [b.id, b]));
    expect(byId['nav.up'].label).toBe('Previous');
    expect(byId['nav.up'].help).toBe('Move selection up');
    expect(byId['nav.down'].label).toBe('Next');
    expect(byId['nav.down'].help).toBe('Move selection down');
    expect(byId['container.start'].keys).toEqual(['i']);
    expect(byId['container.stop'].keys).toEqual(['p']);
    expect(byId['container.restart'].keys).toEqual(['r', 'R', 'shift+R']);
    expect(byId['project.toggle'].keys).toEqual(['enter', 'right']);
    expect(byId['container.logs'].keys).toEqual(['l']);
    expect(byId['project.compose.up']).toBeUndefined();
    expect(byId['project.compose.down']).toBeUndefined();
    expect(byId['project.compose.restart']).toBeUndefined();
    expect(byId['project.compose.rebuild']).toBeUndefined();
  });

  test('compose bindings resolve only when projectComposeReady is true', () => {
    const ready = { ...ALL_PROJECT_FLAGS, projectComposeReady: true };
    const cases = [
      ['u', {}, 'project.compose.up'],
      ['U', {}, 'project.compose.up'],
      ['U', { shift: true }, 'project.compose.up'],
      ['d', {}, 'project.compose.down'],
      ['D', {}, 'project.compose.down'],
      ['D', { shift: true }, 'project.compose.down'],
      ['r', {}, 'project.compose.restart'],
      ['R', {}, 'project.compose.restart'],
      ['R', { shift: true }, 'project.compose.restart'],
      ['b', {}, 'project.compose.rebuild'],
      ['B', {}, 'project.compose.rebuild'],
      ['B', { shift: true }, 'project.compose.rebuild'],
    ];
    for (const [input, key, id] of cases) {
      expect(resolveKey('projects', input, key, ready).id).toBe(id);
    }

    const readyBindings = getBindings('projects', ready).map((b) => b.id);
    expect(readyBindings).toEqual(
      expect.arrayContaining([
        'project.compose.up',
        'project.compose.down',
        'project.compose.restart',
        'project.compose.rebuild',
      ])
    );
    expect(readyBindings).not.toContain('container.restart');

    const notReady = { ...ALL_PROJECT_FLAGS, projectComposeReady: false };
    for (const key of ['u', 'U', 'd', 'D', 'b', 'B']) {
      expect(resolveKey('projects', key, {}, notReady)).toBeNull();
    }
    expect(resolveKey('projects', 'r', {}, notReady).id).toBe(
      'container.restart'
    );
    expect(resolveKey('projects', 'R', {}, notReady).id).toBe(
      'container.restart'
    );
    expect(resolveKey('projects', 'R', { shift: true }, notReady).id).toBe(
      'container.restart'
    );
    const notReadyBindings = getBindings('projects', notReady).map((b) => b.id);
    expect(notReadyBindings).toContain('container.restart');
    expect(notReadyBindings).not.toContain('project.compose.up');
    expect(notReadyBindings).not.toContain('project.compose.down');
    expect(notReadyBindings).not.toContain('project.compose.restart');
    expect(notReadyBindings).not.toContain('project.compose.rebuild');
  });

  test('service or loose rows never offer compose actions and keep container.restart', () => {
    const serviceRow = {
      projectHasSelection: true,
      projectHasService: true,
      projectComposeReady: false,
    };
    for (const key of ['u', 'd', 'b']) {
      expect(resolveKey('projects', key, {}, serviceRow)).toBeNull();
    }
    expect(resolveKey('projects', 'r', {}, serviceRow).id).toBe(
      'container.restart'
    );
    const ids = getBindings('projects', serviceRow).map((b) => b.id);
    expect(ids).toContain('container.restart');
    expect(ids).not.toContain('project.compose.up');
    expect(ids).not.toContain('project.compose.down');
    expect(ids).not.toContain('project.compose.restart');
    expect(ids).not.toContain('project.compose.rebuild');
  });
});

describe('process context', () => {
  test('has only the process bindings', () => {
    expect(KEYMAP.process.map((b) => b.id).sort()).toEqual([
      'process.cancel',
      'process.confirm',
      'process.dismiss',
      'process.interrupt',
    ]);
  });

  test('getActiveContext prefers process while composeStatus is not idle', () => {
    for (const composeStatus of [
      'confirming',
      'running',
      'done',
      'failed',
      'cancelled',
    ]) {
      expect(getActiveContext({ view: 'projects', composeStatus })).toBe(
        'process'
      );
    }
    expect(getActiveContext({ view: 'projects', composeStatus: 'idle' })).toBe(
      'projects'
    );
    expect(getActiveContext({ view: 'projects' })).toBe('projects');
  });

  test('process wins over overlays so the panel owns input', () => {
    expect(
      getActiveContext({
        view: 'projects',
        composeStatus: 'confirming',
        showHelp: true,
        showLogs: true,
        isFiltering: true,
        disconnected: true,
      })
    ).toBe('process');
  });

  test('confirming binds Enter to confirm and Esc to cancel', () => {
    const state = { composeStatus: 'confirming' };
    expect(resolveKey('process', '', { return: true }, state).id).toBe(
      'process.confirm'
    );
    expect(resolveKey('process', '', { escape: true }, state).id).toBe(
      'process.cancel'
    );
    expect(resolveKey('process', '', { escape: true }, state).id).not.toBe(
      'process.interrupt'
    );
    expect(resolveKey('process', 'c', { ctrl: true }, state)).toBeNull();
    expect(getBindings('process', state).map((b) => b.id).sort()).toEqual([
      'process.cancel',
      'process.confirm',
    ]);
  });

  test('running binds Ctrl+C and Esc to interrupt', () => {
    const state = { composeStatus: 'running' };
    expect(resolveKey('process', 'c', { ctrl: true }, state).id).toBe(
      'process.interrupt'
    );
    expect(resolveKey('process', '', { escape: true }, state).id).toBe(
      'process.interrupt'
    );
    expect(resolveKey('process', '', { return: true }, state)).toBeNull();
    expect(getBindings('process', state).map((b) => b.id)).toEqual([
      'process.interrupt',
    ]);
  });

  test.each(['done', 'failed', 'cancelled'])(
    'terminal status %s binds Enter and Esc to dismiss',
    (composeStatus) => {
      const state = { composeStatus };
      expect(resolveKey('process', '', { return: true }, state).id).toBe(
        'process.dismiss'
      );
      expect(resolveKey('process', '', { escape: true }, state).id).toBe(
        'process.dismiss'
      );
      expect(getBindings('process', state).map((b) => b.id)).toEqual([
        'process.dismiss',
      ]);
    }
  );

  test('process labels and help live in STRINGS in English', () => {
    const state = { composeStatus: 'confirming' };
    const confirm = getBindings('process', state).find(
      (b) => b.id === 'process.confirm'
    );
    expect(confirm.label).toBe(STRINGS.projects.compose.keys.confirm.label);
    expect(confirm.help).toBe(STRINGS.projects.compose.keys.confirm.help);
    const running = getBindings('process', { composeStatus: 'running' }).find(
      (b) => b.id === 'process.interrupt'
    );
    expect(running.label).toBe(STRINGS.projects.compose.keys.interrupt.label);
    expect(running.help).toBe(STRINGS.projects.compose.keys.interrupt.help);
  });
});

describe('keyNameOf shift+tab', () => {
  test('reports shift+tab when tab and shift are both set', () => {
    expect(keyNameOf('', { tab: true, shift: true })).toBe('shift+tab');
    expect(keyNameOf('', { tab: true })).toBe('tab');
  });
});
