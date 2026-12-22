/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render } from '@testing-library/react';
import { ProjectRow } from '../src/components/ProjectRow.jsx';
import { STRINGS } from '../src/helpers/strings.js';
import {
  LEGIT,
  expectNoControlBytes,
  hostile,
  nodeWithText,
  sanitised,
} from './support/terminalControls.js';

const baseProject = { name: 'mi-api' };

const renderRow = (props = {}) =>
  render(<ProjectRow project={baseProject} {...props} />);

describe('ProjectRow', () => {
  test('selected row shows the marker in green', () => {
    const { getByText } = renderRow({ isSelected: true });
    const marker = getByText('➤');
    expect(marker.getAttribute('data-color')).toBe('green');
  });

  test('unselected row shows blank space instead of the marker', () => {
    const { container, queryByText } = renderRow({ isSelected: false });
    expect(queryByText('➤')).toBeNull();
    expect(container.textContent.startsWith(' ')).toBe(true);
  });

  test('collapsed project shows the collapsed glyph', () => {
    const { getByText } = renderRow({ isCollapsed: true });
    expect(getByText(STRINGS.projects.collapse.collapsed)).toBeTruthy();
  });

  test('expanded project shows the expanded glyph', () => {
    const { getByText } = renderRow({ isCollapsed: false });
    expect(getByText(STRINGS.projects.collapse.expanded)).toBeTruthy();
  });

  test('truncates a long project name by code points with an ellipsis', () => {
    const { container, getByText } = renderRow({
      project: { name: 'p'.repeat(30) },
    });
    expect(getByText('p'.repeat(21) + '…')).toBeTruthy();
    expect(container.textContent).not.toContain('\n');
    expect(container.querySelectorAll('br')).toHaveLength(0);
  });

  test.each([
    ['up', 'green', STRINGS.projects.summary.up(3, 3)],
    ['partial', 'yellow', STRINGS.projects.summary.partial(1, 3)],
    ['failing', 'red', STRINGS.projects.summary.failing(1, 3, 'db')],
    ['down', 'gray', STRINGS.projects.summary.down()],
    ['never', 'gray', STRINGS.projects.summary.never()],
  ])(
    'renders the %s state symbol and headline in %s',
    (state, color, headline) => {
      const { getByText } = renderRow({
        summary: { state, headline },
      });
      const expected = `${STRINGS.projects.states[state]} ${headline}`;
      const el = getByText(expected);
      expect(el.getAttribute('data-color')).toBe(color);
      if (state === 'failing') {
        expect(el.textContent).toContain('db');
      }
    }
  );

  test('unknown state falls back to a gray symbol', () => {
    const { getByText } = renderRow({
      summary: { state: 'mystery', headline: 'something' },
    });
    const el = getByText(`${STRINGS.projects.states.down} something`);
    expect(el.getAttribute('data-color')).toBe('gray');
  });

  test('never state shows the hollow diamond and "never started" in gray', () => {
    const { getByText } = renderRow({
      summary: { state: 'never', headline: STRINGS.projects.summary.never() },
    });
    const el = getByText('◇ never started');
    expect(el.getAttribute('data-color')).toBe('gray');
  });

  test('hostile project name is sanitised and keeps its words', () => {
    const { container } = renderRow({ project: { name: hostile('proj') } });
    expect(container.textContent).not.toContain('evil.example');
    expectNoControlBytes(container.textContent);
    expect(container.textContent).toContain('proj');
  });

  test('hostile summary headline is sanitised and keeps its words', () => {
    const { container } = renderRow({
      summary: { state: 'up', headline: hostile('head') },
    });
    const headline = nodeWithText(container, sanitised('head'));
    expect(headline).toBeTruthy();
    expect(container.textContent).not.toContain('evil.example');
    expectNoControlBytes(container.textContent);
  });

  test('legitimate characters in the headline are not mangled', () => {
    const { container } = renderRow({
      summary: { state: 'up', headline: LEGIT },
    });
    const headline = nodeWithText(container, LEGIT);
    expect(headline).toBeTruthy();
    expect(headline.textContent).toContain(LEGIT);
    expectNoControlBytes(headline.textContent);
  });

  test.each(['__proto__', 'constructor'])(
    'renders project name %s as plain text without throwing',
    (name) => {
      const { getByText } = renderRow({ project: { name } });
      expect(getByText(name)).toBeTruthy();
    }
  );

  test('missing summary is safe', () => {
    const { container } = renderRow();
    expect(container.textContent).toContain('mi-api');
  });

  test('null summary is safe', () => {
    const { container } = renderRow({ summary: null });
    expect(container.textContent).toContain('mi-api');
  });

  test('missing project is safe', () => {
    expect(() => render(<ProjectRow />)).not.toThrow();
  });
});
