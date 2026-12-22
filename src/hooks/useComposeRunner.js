import { useState, useRef, useCallback, useEffect } from 'react';
import {
  planComposeAction,
  runCompose,
  terminateActiveComposeProcessesSync,
} from '../helpers/composeService.js';
import { createLogBuffer, appendLines } from '../helpers/logBuffer.js';
import { TIMEOUTS } from '../helpers/constants.js';
import { sanitizeTerminalText } from '../helpers/sanitizeTerminalText.js';

const VALID_ACTIONS = new Set(['up', 'down', 'restart', 'rebuild']);

/** How often accumulated output is flushed into React state. */
const FLUSH_INTERVAL_MS = 50;

function makeInitialState() {
  return {
    status: 'idle',
    command: null,
    commands: [],
    lines: [],
    exitCode: null,
    action: null,
    projectName: null,
    cwd: null,
    cancelRequested: false,
    linesDropped: 0,
    currentStepArgs: null,
    currentStepIndex: null,
  };
}

/**
 * Runs Compose actions for the process panel: plan, confirm, execute, cancel
 * and dismiss. Only one process runs at a time and output is bounded by the
 * shared log buffer.
 *
 * @param {Object} [options]
 * @param {() => 'plugin'|'standalone'} [options.getKind]
 * @param {(result: Object) => void} [options.onFinished]
 * @param {number} [options.killGraceMs]
 * @returns {Object}
 */
export function useComposeRunner(options = {}) {
  const [state, setState] = useState(makeInitialState);
  const stateRef = useRef(state);

  const getKindRef = useRef(options.getKind);
  getKindRef.current = options.getKind;
  const onFinishedRef = useRef(options.onFinished);
  onFinishedRef.current = options.onFinished;
  const killGraceMsRef = useRef(options.killGraceMs);
  killGraceMsRef.current = options.killGraceMs;

  const disposedRef = useRef(false);
  const runIdRef = useRef(0);
  const planRef = useRef(null);
  const projectRef = useRef(null);
  const actionRef = useRef(null);
  const kindRef = useRef('plugin');
  const controllerRef = useRef(null);
  const bufferRef = useRef(null);
  const pendingLinesRef = useRef([]);
  const flushTimerRef = useRef(null);

  const updateState = useCallback((patch) => {
    if (disposedRef.current) return;
    const next = { ...stateRef.current, ...patch };
    stateRef.current = next;
    setState(next);
  }, []);

  const clearFlushTimer = useCallback(() => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const flushPendingLines = useCallback(
    (runId, patch = {}) => {
      if (disposedRef.current || runId !== runIdRef.current) return false;
      const pending = pendingLinesRef.current;
      const hasPending = pending.length > 0;
      if (bufferRef.current && hasPending) {
        pendingLinesRef.current = [];
        bufferRef.current = appendLines(bufferRef.current, pending, Date.now());
      }
      if (!hasPending && Object.keys(patch).length === 0) return false;
      const nextPatch = { ...patch };
      if (bufferRef.current) {
        nextPatch.lines = bufferRef.current.lines;
        nextPatch.linesDropped = bufferRef.current.droppedLines;
      }
      updateState(nextPatch);
      return true;
    },
    [updateState]
  );

  const scheduleFlush = useCallback(
    (runId) => {
      if (flushTimerRef.current !== null) return;
      flushTimerRef.current = setTimeout(() => {
        flushTimerRef.current = null;
        flushPendingLines(runId);
      }, FLUSH_INTERVAL_MS);
    },
    [flushPendingLines]
  );

  const notifyFinished = useCallback((runId, result) => {
    if (disposedRef.current || runId !== runIdRef.current) return;
    const callback = onFinishedRef.current;
    if (typeof callback !== 'function') return;
    try {
      callback(result);
    } catch {
      // A callback error must not leave the runner half finished.
    }
  }, []);

  const runPlan = useCallback(
    async (runId, plan, project, action, kind) => {
      let notified = false;

      const finishRun = (status, exitCode, cancelled) => {
        if (disposedRef.current || runId !== runIdRef.current) return;
        clearFlushTimer();
        controllerRef.current = null;
        flushPendingLines(runId, {
          status,
          exitCode,
          cancelRequested: status === 'cancelled',
        });
        if (notified) return;
        notified = true;
        notifyFinished(runId, { status, action, project, exitCode, cancelled });
      };

      const controller = controllerRef.current;
      const signal = controller.signal;
      const onLine = (line) => {
        if (disposedRef.current || runId !== runIdRef.current) return;
        pendingLinesRef.current.push(line);
        scheduleFlush(runId);
      };

      try {
        for (let index = 0; index < plan.steps.length; index += 1) {
          const step = plan.steps[index];
          if (disposedRef.current || runId !== runIdRef.current) return;
          if (signal.aborted) {
            finishRun('cancelled', null, true);
            return;
          }
          updateState({
            currentStepArgs: Array.isArray(step.args)
              ? step.args.slice()
              : null,
            currentStepIndex: index,
          });
          const killGraceMs =
            typeof killGraceMsRef.current === 'number'
              ? killGraceMsRef.current
              : TIMEOUTS.COMPOSE_KILL_GRACE;
          const result = await runCompose(step.args, {
            project: step.target,
            kind,
            cwd: step.cwd,
            onLine,
            signal,
            killGraceMs,
          });
          if (disposedRef.current || runId !== runIdRef.current) return;
          if (result.cancelled || signal.aborted) {
            finishRun('cancelled', null, true);
            return;
          }
          if (result.code !== 0) {
            finishRun('failed', result.code, false);
            return;
          }
        }
        finishRun('done', 0, false);
      } catch (error) {
        if (disposedRef.current || runId !== runIdRef.current) return;
        pendingLinesRef.current.push(
          sanitizeTerminalText(
            `Failed to run Compose: ${error?.message ?? String(error)}`
          )
        );
        finishRun('failed', null, false);
      }
    },
    [
      clearFlushTimer,
      flushPendingLines,
      notifyFinished,
      scheduleFlush,
      updateState,
    ]
  );

  const request = useCallback(
    (action, project) => {
      if (disposedRef.current) return;
      if (stateRef.current.status !== 'idle') return;

      let kind = 'plugin';
      try {
        kind =
          getKindRef.current?.() === 'standalone' ? 'standalone' : 'plugin';
      } catch {
        kind = 'plugin';
      }

      const plan = planComposeAction(project, action, { kind });
      const actionValue = VALID_ACTIONS.has(action) ? action : null;

      if (!plan.ok) {
        planRef.current = null;
        projectRef.current = null;
        actionRef.current = null;
        updateState({
          status: 'failed',
          command: null,
          commands: [],
          lines: [
            sanitizeTerminalText(`Invalid Compose target: ${plan.reason}`),
          ],
          exitCode: null,
          action: actionValue,
          projectName: null,
          cwd: null,
          cancelRequested: false,
          linesDropped: 0,
          currentStepArgs: null,
          currentStepIndex: null,
        });
        return;
      }

      const target = plan.steps[0]?.target ?? null;
      let projectName = null;
      if (typeof target?.projectName === 'string' && target.projectName) {
        projectName = sanitizeTerminalText(target.projectName);
      } else if (
        project &&
        typeof project.name === 'string' &&
        project.name.length > 0
      ) {
        projectName = sanitizeTerminalText(project.name);
      }
      const cwd = target?.workingDir ?? plan.steps[0]?.cwd ?? null;
      const commands = plan.commands.slice();

      planRef.current = plan;
      projectRef.current = project;
      actionRef.current = action;
      kindRef.current = kind;
      updateState({
        status: 'confirming',
        command: commands.join('\n'),
        commands,
        lines: [],
        exitCode: null,
        action,
        projectName,
        cwd,
        cancelRequested: false,
        linesDropped: 0,
        currentStepArgs: null,
        currentStepIndex: null,
      });
    },
    [updateState]
  );

  const confirm = useCallback(() => {
    if (disposedRef.current) return;
    if (stateRef.current.status !== 'confirming') return;
    const plan = planRef.current;
    if (!plan) return;

    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    controllerRef.current = new AbortController();
    bufferRef.current = createLogBuffer();
    pendingLinesRef.current = [];
    clearFlushTimer();
    updateState({
      status: 'running',
      lines: [],
      exitCode: null,
      cancelRequested: false,
      linesDropped: 0,
    });
    runPlan(
      runId,
      plan,
      projectRef.current,
      actionRef.current,
      kindRef.current
    );
  }, [clearFlushTimer, runPlan, updateState]);

  const cancel = useCallback(() => {
    if (disposedRef.current) return;
    const status = stateRef.current.status;
    if (status === 'confirming') {
      clearFlushTimer();
      bufferRef.current = null;
      pendingLinesRef.current = [];
      planRef.current = null;
      projectRef.current = null;
      actionRef.current = null;
      updateState(makeInitialState());
      return;
    }
    if (status === 'running') {
      if (!stateRef.current.cancelRequested) {
        updateState({ cancelRequested: true });
      }
      const controller = controllerRef.current;
      if (controller && !controller.signal.aborted) {
        controller.abort();
      }
    }
  }, [clearFlushTimer, updateState]);

  const dismiss = useCallback(() => {
    if (disposedRef.current) return;
    const status = stateRef.current.status;
    if (status !== 'done' && status !== 'failed' && status !== 'cancelled') {
      return;
    }
    runIdRef.current += 1;
    clearFlushTimer();
    bufferRef.current = null;
    pendingLinesRef.current = [];
    planRef.current = null;
    projectRef.current = null;
    actionRef.current = null;
    controllerRef.current = null;
    updateState(makeInitialState());
  }, [clearFlushTimer, updateState]);

  const dispose = useCallback(() => {
    disposedRef.current = true;
    runIdRef.current += 1;
    clearFlushTimer();
    pendingLinesRef.current = [];
    const controller = controllerRef.current;
    controllerRef.current = null;
    if (controller && !controller.signal.aborted) {
      try {
        controller.abort();
      } catch {
        // The run may already have finished.
      }
    }
    terminateActiveComposeProcessesSync();
    planRef.current = null;
    projectRef.current = null;
    actionRef.current = null;
    bufferRef.current = null;
  }, [clearFlushTimer]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      dispose();
    };
  }, [dispose]);

  return {
    status: state.status,
    command: state.command,
    commands: state.commands,
    lines: state.lines,
    exitCode: state.exitCode,
    action: state.action,
    projectName: state.projectName,
    cwd: state.cwd,
    cancelRequested: state.cancelRequested,
    linesDropped: state.linesDropped,
    currentStepArgs: state.currentStepArgs,
    currentStepIndex: state.currentStepIndex,
    request,
    confirm,
    cancel,
    dismiss,
    dispose,
  };
}
