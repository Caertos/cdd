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
      'project.toggle': STRINGS.projects.bindings.toggle,
      'container.logs': STRINGS.projects.bindings.logs,
    };
    for (const [id, strings] of Object.entries(expected)) {
      const binding = getBindings('projects', ALL_PROJECT_FLAGS).find(
        (b) => b.id === id
      );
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
    expect(byId['container.restart'].keys).toEqual(['r']);
    expect(byId['project.toggle'].keys).toEqual(['enter', 'right']);
    expect(byId['container.logs'].keys).toEqual(['l']);
  });
});

describe('keyNameOf shift+tab', () => {
  test('reports shift+tab when tab and shift are both set', () => {
    expect(keyNameOf('', { tab: true, shift: true })).toBe('shift+tab');
    expect(keyNameOf('', { tab: true })).toBe('tab');
  });
});
