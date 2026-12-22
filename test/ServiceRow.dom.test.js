/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render } from '@testing-library/react';
import { ServiceRow } from '../src/components/ServiceRow.jsx';
import { STRINGS } from '../src/helpers/strings.js';
import { expectNoControlBytes, hostile } from './support/terminalControls.js';

const PROJECT_LABEL = 'com.docker.compose.project';
const SERVICE_LABEL = 'com.docker.compose.service';

const base = {
  id: 'abc123',
  name: 'mi-api-db-1',
  image: 'postgres:17-alpine',
  state: 'exited',
  ports: [],
  labels: { [PROJECT_LABEL]: 'mi-api', [SERVICE_LABEL]: 'db' },
};

const renderRow = (props = {}) => render(<ServiceRow {...props} />);

describe('ServiceRow', () => {
  test('shows the Compose service name instead of the container name', () => {
    const { container, queryByText, getByText } = renderRow({
      container: base,
    });
    expect(getByText('db')).toBeTruthy();
    expect(queryByText('mi-api-db-1')).toBeNull();
    expect(container.textContent).not.toContain('mi-api-db-1');
  });

  test('falls back to the container name when labels are missing', () => {
    const { getByText } = renderRow({
      container: { ...base, name: 'pruebas-nginx', labels: {} },
    });
    expect(getByText('pruebas-nginx')).toBeTruthy();
  });

  test('falls back to the unknown service name when nothing is available', () => {
    const { getByText } = renderRow({
      container: { ...base, name: '', labels: {} },
    });
    expect(getByText(STRINGS.projects.unknownService)).toBeTruthy();
  });

  test('renders the verdict headline with its level colour', () => {
    const { getByText } = renderRow({
      container: base,
      verdict: {
        code: 'stopped',
        level: 'idle',
        headline: 'stopped',
        facts: {},
      },
    });
    const el = getByText('⚪ stopped');
    expect(el.getAttribute('data-color')).toBe('gray');
  });

  test('renders failing verdicts in red', () => {
    const { getByText } = renderRow({
      container: base,
      verdict: {
        code: 'crash-loop',
        level: 'fail',
        headline: 'died 2s',
        facts: {},
      },
    });
    const el = getByText('🔴 died 2s');
    expect(el.getAttribute('data-color')).toBe('red');
  });

  test('selected row shows the marker in green', () => {
    const { getByText } = renderRow({ container: base, isSelected: true });
    expect(getByText('➤').getAttribute('data-color')).toBe('green');
  });

  test('running service renders CPU and MEM stats', () => {
    const { container, getByText } = renderRow({
      container: { ...base, state: 'running' },
      stats: { cpuPercent: '1.5', memPercent: '2.5' },
    });
    expect(getByText(STRINGS.stateRunning)).toBeTruthy();
    expect(container.textContent).toContain('CPU:');
    expect(container.textContent).toContain('MEM:');
  });

  test('stopped service does not render stats', () => {
    const { container } = renderRow({
      container: base,
      stats: { cpuPercent: '1.5', memPercent: '2.5' },
    });
    expect(container.textContent).not.toContain('CPU:');
  });

  test('hostile service label is sanitised and keeps its words', () => {
    const { container } = renderRow({
      container: {
        ...base,
        labels: {
          [PROJECT_LABEL]: 'mi-api',
          [SERVICE_LABEL]: hostile('svc'),
        },
      },
    });
    expect(container.textContent).toContain('svc');
    expect(container.textContent).not.toContain('evil.example');
    expectNoControlBytes(container.textContent);
  });

  test.each([undefined, null, 'nope', 42])(
    'handles %p container without throwing',
    (container) => {
      expect(() => renderRow({ container })).not.toThrow();
    }
  );

  test('passes indent to the wrapper box', () => {
    const { container } = renderRow({ container: base, indent: 4 });
    const wrapper = container.querySelector(
      'div[paddingleft="4"], div[paddingLeft="4"]'
    );
    expect(wrapper).toBeTruthy();
  });
});
