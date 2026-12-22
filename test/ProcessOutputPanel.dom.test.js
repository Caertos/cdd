/**
 * @jest-environment jsdom
 */
import React from 'react';
import { render } from '@testing-library/react';
import { ProcessOutputPanel } from '../src/components/ProcessOutputPanel.jsx';
import { STRINGS } from '../src/helpers/strings.js';
import {
  expectNoControlBytes,
  hostile,
  sanitised,
} from './support/terminalControls.js';

const compose = STRINGS.projects.compose;

/** Direct row nodes rendered by the mocked Box/Text pair. */
function rowNodes(container) {
  const root = container.firstElementChild;
  if (!root) return [];
  return Array.from(root.children).filter((node) => node.tagName === 'SPAN');
}

/** Assert the panel fits in the terminal height it was given. */
function expectFits(container, height) {
  const rows = rowNodes(container);
  const budget = height >= 8 ? height - 2 : height;
  expect(rows.length).toBeLessThanOrEqual(budget);
  return rows;
}

const makeLines = (count) =>
  Array.from({ length: count }, (_, index) => `output-${index}`);

describe('ProcessOutputPanel — idle', () => {
  test('renders nothing while idle', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[]}
        status="idle"
        exitCode={null}
      />
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('ProcessOutputPanel — confirming', () => {
  test('shows the single command, cwd and confirmation hint', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose -f /srv/app/compose.yaml up -d"
        lines={[]}
        status="confirming"
        exitCode={null}
        cwd="/srv/app"
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.confirmTitle);
    expect(text).toContain('docker compose -f /srv/app/compose.yaml up -d');
    expect(text).toContain(compose.cwd('/srv/app'));
    expect(text).toContain(compose.confirmKeys);
  });

  test('shows both rebuild commands in order and the rebuild notices', () => {
    const commands = [
      'docker compose -p blog build --no-cache',
      'docker compose -p blog up -d --force-recreate',
    ];
    const { container } = render(
      <ProcessOutputPanel
        command={commands.join('\n')}
        commands={commands}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        cwd="/srv/blog"
      />
    );
    const text = container.textContent;
    expect(text).toContain(commands[0]);
    expect(text).toContain(commands[1]);
    expect(text.indexOf(commands[0])).toBeLessThan(text.indexOf(commands[1]));
    expect(text).toContain(compose.rebuildNotice);
    expect(text).toContain(compose.confirmKeys);
  });

  test('splits a newline-joined command when no commands array is passed', () => {
    const { container } = render(
      <ProcessOutputPanel
        command={'docker compose build --no-cache\ndocker compose up -d --force-recreate'}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
      />
    );
    const text = container.textContent;
    expect(text).toContain('docker compose build --no-cache');
    expect(text).toContain('docker compose up -d --force-recreate');
  });

  test('down shows the subject count and explicitly says volumes are not touched', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose -p blog down"
        lines={[]}
        status="confirming"
        exitCode={null}
        action="down"
        projectName="blog"
        subjectCount={3}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.downSummary(3));
    expect(text).toContain(compose.volumesPreserved);
    expect(text).toContain('NOT touched');
    expect(text).toContain(compose.confirmKeys);
  });

  test('down without a finite count still says volumes are not touched', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose down"
        lines={[]}
        status="confirming"
        exitCode={null}
        action="down"
      />
    );
    const text = container.textContent;
    expect(text).not.toContain('Stops and removes');
    expect(text).toContain(compose.volumesPreserved);
  });

  test('sanitizes hostile control sequences in command and cwd', () => {
    const { container } = render(
      <ProcessOutputPanel
        command={`docker compose up -d ${hostile('cmd')}`}
        lines={[]}
        status="confirming"
        exitCode={null}
        cwd={hostile('dir')}
      />
    );
    const text = container.textContent;
    expect(text).toContain(sanitised('cmd'));
    expect(text).toContain(sanitised('dir'));
    expect(text).not.toContain('evil.example');
    expectNoControlBytes(text);
  });
});

describe('ProcessOutputPanel — running', () => {
  test('shows the derived title, latest output and cancel hint', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={['one', 'two']}
        status="running"
        exitCode={null}
        action="up"
        projectName="blog"
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.panelTitle('docker compose up -d', 'blog'));
    expect(text).toContain('one');
    expect(text).toContain('two');
    expect(text).toContain(compose.runningKeys);
  });

  test('falls back to the first command line when there is no action', () => {
    const { container } = render(
      <ProcessOutputPanel
        command={'docker compose ps\nsecond line'}
        lines={[]}
        status="running"
        exitCode={null}
        action={null}
        projectName="blog"
      />
    );
    expect(container.textContent).toContain(
      compose.panelTitle('docker compose ps', 'blog')
    );
  });

  test('keeps the newest output lines and drops older ones at small height', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={makeLines(20)}
        status="running"
        exitCode={null}
        action="up"
        projectName="blog"
        height={5}
      />
    );
    const text = container.textContent;
    expect(text).toContain('output-19');
    expect(text).toContain('output-17');
    expect(text).not.toContain('output-16');
    expect(text).toContain(compose.runningKeys);
    expectFits(container, 5);
  });

  test('shows a dropped-lines marker when lines were discarded', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={['latest']}
        status="running"
        exitCode={null}
        action="up"
        projectName="blog"
        linesDropped={42}
      />
    );
    expect(container.textContent).toContain(compose.linesDropped(42));
  });

  test('cancelRequested shows the partial-project warning', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={['one']}
        status="running"
        exitCode={null}
        action="up"
        projectName="blog"
        cancelRequested
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.cancelling);
    expect(text).toMatch(/partially up/);
  });

  test('sanitizes hostile project name and output lines', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[hostile('out')]}
        status="running"
        exitCode={null}
        action="up"
        projectName={hostile('p')}
      />
    );
    const text = container.textContent;
    expect(text).toContain(sanitised('p'));
    expect(text).toContain(sanitised('out'));
    expect(text).not.toContain('evil.example');
    expectNoControlBytes(text);
  });

  test('running title follows the actual rebuild step from currentStepArgs', () => {
    const commands = [
      'docker compose build --no-cache',
      'docker compose up -d --force-recreate',
    ];
    const first = render(
      <ProcessOutputPanel
        commands={commands}
        command={commands.join('\n')}
        lines={[]}
        status="running"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        currentStepArgs={['build', '--no-cache']}
      />
    );
    expect(first.container.textContent).toContain(
      compose.panelTitle('docker compose build --no-cache', 'blog')
    );
    first.unmount();

    const second = render(
      <ProcessOutputPanel
        commands={commands}
        command={commands.join('\n')}
        lines={['ok']}
        status="running"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        currentStepArgs={['up', '-d', '--force-recreate']}
      />
    );
    const text = second.container.textContent;
    expect(text).toContain(
      compose.panelTitle('docker compose up -d --force-recreate', 'blog')
    );
    expect(text).not.toContain(
      compose.panelTitle('docker compose build --no-cache', 'blog')
    );
  });
});

describe('ProcessOutputPanel — results', () => {
  test('done shows the finish line with the exit code and result hint', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose down"
        lines={['output-0']}
        status="done"
        exitCode={0}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.done(0));
    expect(text).toContain('output-0');
    expect(text).toContain(compose.resultKeys);
  });

  test('done without an exit code reports zero', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose down"
        lines={[]}
        status="done"
        exitCode={null}
      />
    );
    expect(container.textContent).toContain(compose.done(0));
  });

  test('failed shows the exit code and Compose error text verbatim', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[
          'some progress',
          'Error response from daemon: port 5432 already allocated',
        ]}
        status="failed"
        exitCode={1}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.failed(1));
    expect(text).toContain(
      'Error response from daemon: port 5432 already allocated'
    );
    expect(text).toContain(compose.resultKeys);
  });

  test('failed keeps the last error lines visible with long output', () => {
    const lines = [
      ...makeLines(60),
      'Error response from daemon: port 5432 already allocated',
    ];
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={lines}
        status="failed"
        exitCode={1}
        height={11}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.failed(1));
    expect(text).toContain(
      'Error response from daemon: port 5432 already allocated'
    );
    expect(text).not.toContain('output-0');
    expect(text).toContain(compose.resultKeys);
    expectFits(container, 11);
  });

  test('sanitizes hostile Compose error output', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[`Error: ${hostile('boom')}`]}
        status="failed"
        exitCode={2}
      />
    );
    const text = container.textContent;
    expect(text).toContain('Error:');
    expect(text).toContain(sanitised('boom'));
    expect(text).not.toContain('evil.example');
    expectNoControlBytes(text);
  });

  test('cancelled says the project may be left partially up', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[]}
        status="cancelled"
        exitCode={null}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.cancelled);
    expect(text).toMatch(/partially up/);
    expect(text).toContain(compose.resultKeys);
  });
});

describe('ProcessOutputPanel — height ceiling', () => {
  test('typical short command at 80 columns is shown in full', () => {
    const command =
      'docker compose -f /home/carlos/proyectos/blog/compose.yaml up -d';
    const { container } = render(
      <ProcessOutputPanel
        command={command}
        lines={[]}
        status="confirming"
        exitCode={null}
        cwd="/home/carlos/proyectos/blog"
      />
    );
    expect(container.textContent).toContain(command);
  });

  test('height 5 confirmation keeps commands, notice and hint and never exceeds 5 rows', () => {
    const commands = [
      'docker compose build --no-cache',
      'docker compose up -d --force-recreate',
    ];
    const { container } = render(
      <ProcessOutputPanel
        command={commands.join('\n')}
        commands={commands}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        cwd="/srv/blog"
        height={5}
      />
    );
    const text = container.textContent;
    expect(text).toContain(commands[0]);
    expect(text).toContain(commands[1]);
    expect(text).toContain(compose.rebuildNotice);
    expect(text).toContain(compose.confirmKeys);
    expectFits(container, 5);
  });

  test('height 5 down confirmation keeps the volume notice and hint', () => {
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose down"
        lines={[]}
        status="confirming"
        exitCode={null}
        action="down"
        subjectCount={3}
        cwd="/srv/blog"
        height={5}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.downSummary(3));
    expect(text).toContain(compose.volumesPreserved);
    expect(text).toContain(compose.confirmKeys);
    expectFits(container, 5);
  });

  test('height 5 with many commands keeps what fits, marks the cut and keeps notices', () => {
    const commands = Array.from(
      { length: 8 },
      (_, index) => `docker compose command-${index}`
    );
    const { container } = render(
      <ProcessOutputPanel
        command={commands.join('\n')}
        commands={commands}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
        height={5}
      />
    );
    const text = container.textContent;
    expect(text).toContain('docker compose command-0');
    expect(text).toContain(compose.rebuildNotice);
    expect(text).toContain(compose.confirmKeys);
    expect(text).toContain('…');
    expect(text).not.toContain('command-7');
    expectFits(container, 5);
  });

  test('height 5 failed output keeps the last error and respects the ceiling', () => {
    const lines = makeLines(80);
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[...lines, 'Error response from daemon: last error']}
        status="failed"
        exitCode={1}
        height={5}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.failed(1));
    expect(text).toContain('Error response from daemon: last error');
    expect(text).toContain(compose.resultKeys);
    expect(text).not.toContain('output-0');
    expectFits(container, 5);
  });

  test('height 11 failed output respects the bordered ceiling and shows last lines', () => {
    const lines = makeLines(80);
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[...lines, 'Error response from daemon: last error']}
        status="failed"
        exitCode={1}
        height={11}
      />
    );
    const text = container.textContent;
    expect(text).toContain(compose.failed(1));
    expect(text).toContain('Error response from daemon: last error');
    expect(text).toContain(compose.resultKeys);
    expectFits(container, 11);
  });

  test('a very long error line wraps across rows instead of truncating from the right', () => {
    const longError = `Error: ${'E'.repeat(400)}`;
    const { container } = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[longError]}
        status="failed"
        exitCode={1}
        columns={80}
        height={11}
      />
    );
    const rows = expectFits(container, 11);
    const outputRows = rows.slice(1, rows.length - 1);
    expect(outputRows.length).toBeGreaterThan(1);
    expect(outputRows.map((row) => row.textContent).join('')).toBe(longError);
    expect(container.textContent).not.toContain('…');
  });

  test.each([11, 5])(
    'Docker networking error keeps its reason visible at height %i',
    (height) => {
      const dockerError =
        'Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint cddt-nuevo-web-1 (hash largo): Bind for 0.0.0.0:18090 failed: port is already allocated';
      const { container } = render(
        <ProcessOutputPanel
          command="docker compose up -d"
          lines={[dockerError]}
          status="failed"
          exitCode={1}
          columns={80}
          height={height}
        />
      );
      const text = container.textContent;
      expect(text).toContain(dockerError);
      expect(text).toContain('port is already allocated');
      expectFits(container, height);
    }
  );

  test('height 5 rebuild confirmation with long -f paths keeps both commands, notice and hint', () => {
    const longPath = `/very/long/${'segment/'.repeat(18)}project/compose.yaml`;
    const commands = [
      `docker compose -p blog -f ${longPath} build --no-cache`,
      `docker compose -p blog -f ${longPath} up -d --force-recreate`,
    ];
    for (const height of [5, 11]) {
      const { container, unmount } = render(
        <ProcessOutputPanel
          command={commands.join('\n')}
          commands={commands}
          lines={[]}
          status="confirming"
          exitCode={null}
          action="rebuild"
          projectName="blog"
          cwd="/srv/blog"
          columns={80}
          height={height}
        />
      );
      const text = container.textContent;
      expect(text).toContain('build --no-cache');
      expect(text).toContain('up -d --force-recreate');
      expect(text).toContain(compose.rebuildNotice);
      expect(text).toContain(compose.confirmKeys);
      expect(text).toContain('docker compose');
      expect(text).toContain('-p blog');
      expect(text).toContain('…');
      expectFits(container, height);
      unmount();
    }
  });

  test('B confirmation keeps a quoted -f path with spaces as one token and abbreviates its middle', () => {
    const spacedPath = `"/very/long path/${'with spaces/'.repeat(14)}my project/compose.yaml"`;
    const commands = [
      `docker compose -p blog -f ${spacedPath} build --no-cache`,
      `docker compose -p blog -f ${spacedPath} up -d --force-recreate`,
    ];
    const { container } = render(
      <ProcessOutputPanel
        command={commands.join('\n')}
        commands={commands}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        columns={80}
        height={5}
      />
    );
    const text = container.textContent;
    expect(text).toContain('build --no-cache');
    expect(text).toContain('up -d --force-recreate');
    expect(text).toContain('…');
    expect(text).toMatch(/"\/very[^"]*…[^"]*compose\.yaml"/);
    expect(text).toContain(compose.confirmKeys);
    expectFits(container, 5);
  });

  test('B confirmation uses the wider width at columns=120 and only abbreviates when needed', () => {
    const longPath = `/very/long/${'segment/'.repeat(18)}project/compose.yaml`;
    const commands = [
      `docker compose -p blog -f ${longPath} build --no-cache`,
      `docker compose -p blog -f ${longPath} up -d --force-recreate`,
    ];
    const wide = render(
      <ProcessOutputPanel
        command={commands.join('\n')}
        commands={commands}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        columns={120}
        height={11}
      />
    );
    const wideText = wide.container.textContent;
    expect(wideText).toContain(commands[0]);
    expect(wideText).toContain(commands[1]);
    expect(wideText).not.toContain('…');
    expect(wideText).toContain(compose.confirmKeys);
    expectFits(wide.container, 11);
    wide.unmount();

    const compact = render(
      <ProcessOutputPanel
        command={commands.join('\n')}
        commands={commands}
        lines={[]}
        status="confirming"
        exitCode={null}
        action="rebuild"
        projectName="blog"
        columns={120}
        height={5}
      />
    );
    const compactText = compact.container.textContent;
    expect(compactText).toContain('build --no-cache');
    expect(compactText).toContain('up -d --force-recreate');
    expect(compactText).toContain(compose.rebuildNotice);
    expect(compactText).toContain(compose.confirmKeys);
    expect(compactText).toContain('…');
    expectFits(compact.container, 5);
  });

  test('columns=120 uses the wider terminal width instead of wrapping at 72', () => {
    const line = `Error: ${'E'.repeat(100)}`;
    const wide = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[line]}
        status="failed"
        exitCode={1}
        columns={120}
        height={11}
      />
    );
    const wideRows = expectFits(wide.container, 11);
    const wideOutput = wideRows.slice(1, wideRows.length - 1);
    expect(wideOutput).toHaveLength(1);
    expect(wideOutput[0].textContent).toBe(line);
    wide.unmount();

    const narrow = render(
      <ProcessOutputPanel
        command="docker compose up -d"
        lines={[line]}
        status="failed"
        exitCode={1}
        columns={80}
        height={11}
      />
    );
    const narrowRows = expectFits(narrow.container, 11);
    const narrowOutput = narrowRows.slice(1, narrowRows.length - 1);
    expect(narrowOutput.length).toBeGreaterThan(1);
    expect(narrowOutput.map((row) => row.textContent).join('')).toBe(line);
  });

  test('height 5 and 11 never leak control bytes even with hostile input', () => {
    for (const height of [5, 11]) {
      const { container, unmount } = render(
        <ProcessOutputPanel
          command={`docker compose up -d ${hostile('cmd')}`}
          lines={[hostile('line'), 'plain']}
          status="failed"
          exitCode={1}
          action="up"
          projectName={hostile('p')}
          cwd={hostile('dir')}
          height={height}
        />
      );
      expectNoControlBytes(container.textContent);
      expectFits(container, height);
      unmount();
    }
  });
});
