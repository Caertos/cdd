/**
 * @jest-environment jsdom
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderHook, render, act } from '@testing-library/react';
import { jest } from '@jest/globals';

// Keep the output buffer small so the bounded-output test can overflow it
// without producing tens of megabytes of process output.
const previousMaxLines = process.env.CDD_LOG_MAX_LINES;
process.env.CDD_LOG_MAX_LINES = '500';

const { useComposeRunner } = await import(
  '../src/hooks/useComposeRunner.js'
);
const { terminateActiveComposeProcessesSync } = await import(
  '../src/helpers/composeService.js'
);
const { createFakeDockerEnv } = await import('./support/fakeDocker.js');

const cleanups = [];

afterEach(() => {
  terminateActiveComposeProcessesSync();
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    try {
      cleanup();
    } catch {
      // Best-effort test cleanup.
    }
  }
});

afterAll(() => {
  if (previousMaxLines === undefined) {
    delete process.env.CDD_LOG_MAX_LINES;
  } else {
    process.env.CDD_LOG_MAX_LINES = previousMaxLines;
  }
});

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdd-runner-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFixture() {
  const root = tempDir();
  const workDir = path.join(root, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  const file = path.join(workDir, 'compose.yaml');
  const envFile = path.join(workDir, '.env');
  fs.writeFileSync(file, 'services:\n  web:\n    image: nginx\n');
  fs.writeFileSync(envFile, 'A=1\n');
  const project = {
    source: 'label',
    projectName: 'shop',
    workingDir: workDir,
    configFiles: [file],
    envFiles: [envFile],
  };
  return { root, workDir, file, envFile, project };
}

function upDisplay(fixture) {
  return `docker compose -p shop -f ${fixture.file} --env-file ${fixture.envFile} up -d`;
}

function upArgs(fixture) {
  return [
    'compose',
    '-p',
    'shop',
    '-f',
    fixture.file,
    '--env-file',
    fixture.envFile,
    'up',
    '-d',
  ];
}

function installFakeDocker(body, options = {}) {
  const { name = 'docker' } = options;
  const bin = createFakeDockerEnv();
  cleanups.push(() => bin.cleanup());
  const stateDir = tempDir();
  const logPath = path.join(stateDir, 'calls.log');
  const bodyText =
    typeof body === 'function' ? body({ logPath, stateDir }) : body;
  bin.write(
    name,
    `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({
  args,
  cwd: process.cwd(),
  env: {
    COMPOSE_ANSI: process.env.COMPOSE_ANSI,
    COMPOSE_PROGRESS: process.env.COMPOSE_PROGRESS,
  },
}) + '\\n');
${bodyText}
`
  );
  const restore = bin.install();
  cleanups.push(restore);
  return { bin, logPath, stateDir };
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return [];
  return raw.split('\n').map((line) => JSON.parse(line));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForPid(file, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const raw = fs.readFileSync(file, 'utf8').trim();
      if (raw) return Number(raw);
    } catch {
      // Not written yet.
    }
    await delay(20);
  }
  throw new Error(`Timed out waiting for PID file ${file}`);
}

async function waitForFile(file, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(file)) return;
    await delay(20);
  }
  throw new Error(`Timed out waiting for file ${file}`);
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function waitForDead(pid, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!isAlive(pid)) return true;
    await delay(20);
  }
  return !isAlive(pid);
}

function killIfAlive(pid) {
  if (!pid || !isAlive(pid)) return;
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Best effort.
  }
}

async function waitForState(handle, expectedStatus, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (handle.current && handle.current.status === expectedStatus) return;
    await act(async () => {
      await delay(10);
    });
  }
  throw new Error(
    `Timed out waiting for status ${expectedStatus} (currently ${
      handle.current ? handle.current.status : 'none'
    })`
  );
}

describe('useComposeRunner', () => {
  test('walks request -> confirming -> running -> done and dismisses to idle', async () => {
    const fixture = makeFixture();
    const fake = installFakeDocker(`
process.stdout.write('out-one\\n\\u001b[31mout-two\\u001b[0m\\n');
process.stderr.write('err-one\\n');
`);
    const onFinished = jest.fn();
    const { result } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );

    act(() => {
      result.current.request('up', fixture.project);
    });

    expect(result.current.status).toBe('confirming');
    expect(result.current.action).toBe('up');
    expect(result.current.projectName).toBe('shop');
    expect(result.current.cwd).toBe(fixture.workDir);
    expect(result.current.command).toBe(upDisplay(fixture));
    expect(result.current.commands).toEqual([upDisplay(fixture)]);
    expect(result.current.lines).toEqual([]);
    expect(result.current.exitCode).toBeNull();
    expect(result.current.cancelRequested).toBe(false);
    expect(result.current.linesDropped).toBe(0);
    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();
    expect(fs.existsSync(fake.logPath)).toBe(false);
    expect(onFinished).not.toHaveBeenCalled();

    act(() => {
      result.current.confirm();
    });
    expect(result.current.status).toBe('running');
    expect(result.current.currentStepArgs).toEqual(['up', '-d']);
    expect(result.current.currentStepIndex).toBe(0);

    await waitForState(result, 'done');
    expect(result.current.exitCode).toBe(0);
    expect(result.current.command).toBe(upDisplay(fixture));
    expect(result.current.lines).toEqual(
      expect.arrayContaining(['out-one', 'out-two', 'err-one'])
    );
    expect(result.current.lines).toHaveLength(3);
    expect(result.current.cancelRequested).toBe(false);
    expect(readJsonLines(fake.logPath)).toEqual([
      {
        args: upArgs(fixture),
        cwd: fixture.workDir,
        env: { COMPOSE_ANSI: 'never', COMPOSE_PROGRESS: 'plain' },
      },
    ]);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith({
      status: 'done',
      action: 'up',
      project: fixture.project,
      exitCode: 0,
      cancelled: false,
    });

    act(() => {
      result.current.dismiss();
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.command).toBeNull();
    expect(result.current.commands).toEqual([]);
    expect(result.current.lines).toEqual([]);
    expect(result.current.exitCode).toBeNull();
    expect(result.current.action).toBeNull();
    expect(result.current.projectName).toBeNull();
    expect(result.current.cwd).toBeNull();
    expect(result.current.cancelRequested).toBe(false);
    expect(result.current.linesDropped).toBe(0);
    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();
  });

  test('cancel from confirming executes nothing and returns to idle', async () => {
    const fixture = makeFixture();
    const fake = installFakeDocker(`process.stdout.write('should not run\\n');`);
    const onFinished = jest.fn();
    const { result } = renderHook(() => useComposeRunner({ onFinished }));

    act(() => {
      result.current.request('down', fixture.project);
    });
    expect(result.current.status).toBe('confirming');

    act(() => {
      result.current.cancel();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.command).toBeNull();
    expect(result.current.commands).toEqual([]);
    expect(result.current.lines).toEqual([]);
    expect(result.current.exitCode).toBeNull();
    expect(result.current.action).toBeNull();
    expect(result.current.projectName).toBeNull();
    expect(result.current.cwd).toBeNull();
    expect(result.current.cancelRequested).toBe(false);
    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();

    await act(async () => {
      await delay(60);
    });
    expect(fs.existsSync(fake.logPath)).toBe(false);
    expect(onFinished).not.toHaveBeenCalled();
  });

  test('cancel while running aborts the process group, keeps cancelRequested true and does not exit', async () => {
    const fixture = makeFixture();
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit must not be called');
    });
    cleanups.push(() => exitSpy.mockRestore());
    const childCode =
      "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";
    let parentPidFile;
    let childPidFile;
    installFakeDocker(({ stateDir }) => {
      parentPidFile = path.join(stateDir, 'parent.pid');
      childPidFile = path.join(stateDir, 'child.pid');
      return `
const { spawn } = require('node:child_process');
fs.writeFileSync(${JSON.stringify(parentPidFile)}, String(process.pid));
const child = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`;
    });
    const onFinished = jest.fn();
    const { result } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );

    act(() => {
      result.current.request('up', fixture.project);
    });
    act(() => {
      result.current.confirm();
    });
    expect(result.current.status).toBe('running');

    const parentPid = await waitForPid(parentPidFile);
    const childPid = await waitForPid(childPidFile);
    cleanups.push(() => killIfAlive(parentPid));
    cleanups.push(() => killIfAlive(childPid));
    expect(isAlive(parentPid)).toBe(true);
    expect(isAlive(childPid)).toBe(true);

    act(() => {
      result.current.cancel();
    });
    expect(result.current.status).toBe('running');
    expect(result.current.cancelRequested).toBe(true);

    await waitForState(result, 'cancelled');
    expect(result.current.cancelRequested).toBe(true);
    expect(result.current.exitCode).toBeNull();
    expect(exitSpy).not.toHaveBeenCalled();
    expect(await waitForDead(parentPid)).toBe(true);
    expect(await waitForDead(childPid)).toBe(true);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith({
      status: 'cancelled',
      action: 'up',
      project: fixture.project,
      exitCode: null,
      cancelled: true,
    });
  });

  test('rebuild runs build --no-cache then up -d --force-recreate with exact identity', async () => {
    const fixture = makeFixture();
    const fake = installFakeDocker(`process.stdout.write('call\\n');`);
    const onFinished = jest.fn();
    const { result } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );
    const buildDisplay = `docker compose -p shop -f ${fixture.file} --env-file ${fixture.envFile} build --no-cache`;
    const upDisplayText = `docker compose -p shop -f ${fixture.file} --env-file ${fixture.envFile} up -d --force-recreate`;

    act(() => {
      result.current.request('rebuild', fixture.project);
    });
    expect(result.current.status).toBe('confirming');
    expect(result.current.action).toBe('rebuild');
    expect(result.current.commands).toEqual([buildDisplay, upDisplayText]);
    expect(result.current.command).toBe(`${buildDisplay}\n${upDisplayText}`);

    act(() => {
      result.current.confirm();
    });
    await waitForState(result, 'done');

    expect(result.current.exitCode).toBe(0);
    expect(result.current.lines).toEqual(['call', 'call']);
    expect(readJsonLines(fake.logPath).map((call) => call.args)).toEqual([
      [
        'compose',
        '-p',
        'shop',
        '-f',
        fixture.file,
        '--env-file',
        fixture.envFile,
        'build',
        '--no-cache',
      ],
      [
        'compose',
        '-p',
        'shop',
        '-f',
        fixture.file,
        '--env-file',
        fixture.envFile,
        'up',
        '-d',
        '--force-recreate',
      ],
    ]);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith({
      status: 'done',
      action: 'rebuild',
      project: fixture.project,
      exitCode: 0,
      cancelled: false,
    });
  });

  test('currentStepArgs tracks each rebuild step and resets on request and dismiss', async () => {
    const fixture = makeFixture();
    let upStartedFile;
    installFakeDocker(({ stateDir }) => {
      upStartedFile = path.join(stateDir, 'up.started');
      return `
if (args.includes('build')) {
  setTimeout(() => { process.stdout.write('build done\\n'); }, 120);
} else {
  fs.writeFileSync(${JSON.stringify(upStartedFile)}, 'up');
  setTimeout(() => { process.stdout.write('up done\\n'); }, 120);
}
`;
    });
    const { result } = renderHook(() =>
      useComposeRunner({ killGraceMs: 100 })
    );

    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();

    act(() => {
      result.current.request('rebuild', fixture.project);
    });
    expect(result.current.status).toBe('confirming');
    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();

    act(() => {
      result.current.confirm();
    });
    expect(result.current.status).toBe('running');
    expect(result.current.currentStepArgs).toEqual(['build', '--no-cache']);
    expect(result.current.currentStepIndex).toBe(0);

    await waitForFile(upStartedFile);
    await act(async () => {
      await delay(20);
    });
    expect(result.current.currentStepArgs).toEqual([
      'up',
      '-d',
      '--force-recreate',
    ]);
    expect(result.current.currentStepIndex).toBe(1);

    await waitForState(result, 'done');
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();
  });

  test('rebuild stops after a failed build and never runs up', async () => {    const fixture = makeFixture();
    const fake = installFakeDocker(`
if (args.includes('build')) {
  process.stdout.write('build failed here\\n');
  process.stderr.write('error detail\\n');
  process.exitCode = 1;
} else {
  process.stdout.write('up should not run\\n');
}
`);
    const onFinished = jest.fn();
    const { result } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );

    act(() => {
      result.current.request('rebuild', fixture.project);
    });
    act(() => {
      result.current.confirm();
    });
    await waitForState(result, 'failed');

    expect(result.current.status).toBe('failed');
    expect(result.current.exitCode).toBe(1);
    expect(result.current.lines).toEqual(
      expect.arrayContaining(['build failed here', 'error detail'])
    );
    const calls = readJsonLines(fake.logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(-2)).toEqual(['build', '--no-cache']);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith({
      status: 'failed',
      action: 'rebuild',
      project: fixture.project,
      exitCode: 1,
      cancelled: false,
    });
  });

  test('cancelling during the rebuild build never runs up', async () => {
    const fixture = makeFixture();
    let readyFile;
    let pidFile;
    const fake = installFakeDocker(({ stateDir }) => {
      readyFile = path.join(stateDir, 'ready');
      pidFile = path.join(stateDir, 'build.pid');
      return `
if (args.includes('build')) {
  fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
  fs.writeFileSync(${JSON.stringify(readyFile)}, 'ready');
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 1000);
} else {
  process.stdout.write('up should not run\\n');
}
`;
    });
    const onFinished = jest.fn();
    const { result } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );

    act(() => {
      result.current.request('rebuild', fixture.project);
    });
    act(() => {
      result.current.confirm();
    });
    await waitForFile(readyFile);
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    cleanups.push(() => killIfAlive(pid));

    act(() => {
      result.current.cancel();
    });
    await waitForState(result, 'cancelled');

    expect(result.current.status).toBe('cancelled');
    expect(result.current.exitCode).toBeNull();
    expect(result.current.cancelRequested).toBe(true);
    const calls = readJsonLines(fake.logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(-2)).toEqual(['build', '--no-cache']);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith({
      status: 'cancelled',
      action: 'rebuild',
      project: fixture.project,
      exitCode: null,
      cancelled: true,
    });
  });

  test('only one run at a time: double confirm and requests while busy are ignored', async () => {
    const fixture = makeFixture();
    const fake = installFakeDocker(`
setTimeout(() => {
  process.stdout.write('done\\n');
}, 120);
`);
    const { result } = renderHook(() => useComposeRunner({ killGraceMs: 100 }));

    act(() => {
      result.current.request('up', fixture.project);
    });
    act(() => {
      result.current.request('down', fixture.project);
    });
    expect(result.current.status).toBe('confirming');
    expect(result.current.action).toBe('up');
    expect(result.current.command).toBe(upDisplay(fixture));

    act(() => {
      result.current.confirm();
    });
    act(() => {
      result.current.confirm();
      result.current.request('down', fixture.project);
      result.current.request('restart', fixture.project);
    });
    expect(result.current.status).toBe('running');

    await waitForState(result, 'done');
    const calls = readJsonLines(fake.logPath);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(upArgs(fixture));

    act(() => {
      result.current.request('down', fixture.project);
    });
    expect(result.current.status).toBe('done');
    expect(result.current.command).toBe(upDisplay(fixture));
    expect(readJsonLines(fake.logPath)).toHaveLength(1);
  });

  test('coalesces renders and bounds output through logBuffer with sanitized lines', async () => {
    const fixture = makeFixture();
    installFakeDocker(`
let out = '';
for (let i = 0; i < 3000; i += 1) {
  out += '\\u001b[31mline-' + i + '\\u001b[0m\\n';
}
process.stdout.write(out);
`);
    const expose = { current: null };
    let renders = 0;
    function Harness() {
      const runner = useComposeRunner({ killGraceMs: 100 });
      renders += 1;
      expose.current = runner;
      return null;
    }
    render(<Harness />);

    act(() => {
      expose.current.request('up', fixture.project);
    });
    act(() => {
      expose.current.confirm();
    });
    await waitForState(expose, 'done', 6000);

    expect(expose.current.exitCode).toBe(0);
    expect(expose.current.lines).toHaveLength(500);
    expect(expose.current.linesDropped).toBe(2500);
    expect(expose.current.lines[0]).toBe('line-2500');
    expect(expose.current.lines[499]).toBe('line-2999');
    expect(
      expose.current.lines.every((line) => /^line-\d+$/.test(line))
    ).toBe(true);
    expect(
      expose.current.lines.every(
        (line) => !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(line)
      )
    ).toBe(true);
    expect(renders).toBeLessThan(50);
  });

  test('calls the latest onFinished exactly once per completed run', async () => {
    const fixture = makeFixture();
    installFakeDocker(`process.stdout.write('ok\\n');`);
    const first = jest.fn();
    const second = jest.fn();
    const { result, rerender } = renderHook(
      ({ onFinished }) => useComposeRunner({ onFinished, killGraceMs: 100 }),
      { initialProps: { onFinished: first } }
    );

    act(() => {
      result.current.request('up', fixture.project);
    });
    rerender({ onFinished: second });
    act(() => {
      result.current.confirm();
    });
    await waitForState(result, 'done');

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith({
      status: 'done',
      action: 'up',
      project: fixture.project,
      exitCode: 0,
      cancelled: false,
    });
  });

  test('reports an invalid plan as failed without spawning anything', async () => {
    const fixture = makeFixture();
    const fake = installFakeDocker(`process.stdout.write('nope\\n');`);
    const onFinished = jest.fn();
    const { result } = renderHook(() => useComposeRunner({ onFinished }));
    const invalid = { ...fixture.project, workingDir: 'relative/path' };

    act(() => {
      result.current.request('up', invalid);
    });

    expect(result.current.status).toBe('failed');
    expect(result.current.exitCode).toBeNull();
    expect(result.current.lines).toEqual([
      'Invalid Compose target: invalid-working-dir',
    ]);
    expect(result.current.command).toBeNull();
    expect(result.current.commands).toEqual([]);
    expect(result.current.action).toBe('up');
    expect(result.current.projectName).toBeNull();
    expect(result.current.cwd).toBeNull();
    expect(result.current.currentStepArgs).toBeNull();
    expect(result.current.currentStepIndex).toBeNull();
    expect(onFinished).not.toHaveBeenCalled();

    await act(async () => {
      await delay(50);
    });
    expect(fs.existsSync(fake.logPath)).toBe(false);

    act(() => {
      result.current.dismiss();
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.lines).toEqual([]);
    expect(result.current.action).toBeNull();

    act(() => {
      result.current.request('explode', fixture.project);
    });
    expect(result.current.status).toBe('failed');
    expect(result.current.lines).toEqual([
      'Invalid Compose target: invalid-action',
    ]);
    expect(result.current.action).toBeNull();
  });

  test('dismiss only works from terminal states', async () => {
    const fixture = makeFixture();
    installFakeDocker(`process.stdout.write('ok\\n');`);
    const { result } = renderHook(() => useComposeRunner({ killGraceMs: 100 }));

    act(() => {
      result.current.dismiss();
    });
    expect(result.current.status).toBe('idle');

    act(() => {
      result.current.request('up', fixture.project);
    });
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.status).toBe('confirming');
    expect(result.current.command).toBe(upDisplay(fixture));

    act(() => {
      result.current.confirm();
    });
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.status).toBe('running');

    await waitForState(result, 'done');
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.status).toBe('idle');
  });

  test('dispose kills active processes and late results do not change state or call onFinished', async () => {
    const fixture = makeFixture();
    let pidFile;
    installFakeDocker(({ stateDir }) => {
      pidFile = path.join(stateDir, 'pid');
      return `
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`;
    });
    const onFinished = jest.fn();
    const { result } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );

    act(() => {
      result.current.request('up', fixture.project);
    });
    act(() => {
      result.current.confirm();
    });
    const pid = await waitForPid(pidFile);
    cleanups.push(() => killIfAlive(pid));
    expect(isAlive(pid)).toBe(true);

    act(() => {
      result.current.dispose();
    });
    expect(await waitForDead(pid)).toBe(true);

    await act(async () => {
      await delay(100);
    });
    expect(result.current.status).toBe('running');
    expect(onFinished).not.toHaveBeenCalled();
  });

  test('unmounting cancels the active run and leaves no orphan process group', async () => {
    const fixture = makeFixture();
    const childCode =
      "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";
    let parentPidFile;
    let childPidFile;
    installFakeDocker(({ stateDir }) => {
      parentPidFile = path.join(stateDir, 'parent.pid');
      childPidFile = path.join(stateDir, 'child.pid');
      return `
const { spawn } = require('node:child_process');
fs.writeFileSync(${JSON.stringify(parentPidFile)}, String(process.pid));
const child = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`;
    });
    const onFinished = jest.fn();
    const { result, unmount } = renderHook(() =>
      useComposeRunner({ onFinished, killGraceMs: 100 })
    );

    act(() => {
      result.current.request('up', fixture.project);
    });
    act(() => {
      result.current.confirm();
    });
    const parentPid = await waitForPid(parentPidFile);
    const childPid = await waitForPid(childPidFile);
    cleanups.push(() => killIfAlive(parentPid));
    cleanups.push(() => killIfAlive(childPid));
    expect(isAlive(parentPid)).toBe(true);
    expect(isAlive(childPid)).toBe(true);

    unmount();

    expect(await waitForDead(parentPid)).toBe(true);
    expect(await waitForDead(childPid)).toBe(true);
    await delay(100);
    expect(onFinished).not.toHaveBeenCalled();
  });

  test('uses getKind to plan and execute standalone docker-compose', async () => {
    const fixture = makeFixture();
    const fake = installFakeDocker(`process.stdout.write('down ok\\n');`, {
      name: 'docker-compose',
    });
    const { result } = renderHook(() =>
      useComposeRunner({ getKind: () => 'standalone', killGraceMs: 100 })
    );
    const expected = `docker-compose -p shop -f ${fixture.file} --env-file ${fixture.envFile} down`;

    act(() => {
      result.current.request('down', fixture.project);
    });
    expect(result.current.status).toBe('confirming');
    expect(result.current.command).toBe(expected);
    expect(result.current.commands).toEqual([expected]);

    act(() => {
      result.current.confirm();
    });
    await waitForState(result, 'done');
    expect(result.current.exitCode).toBe(0);
    expect(readJsonLines(fake.logPath).map((call) => call.args)).toEqual([
      ['-p', 'shop', '-f', fixture.file, '--env-file', fixture.envFile, 'down'],
    ]);
  });
});
