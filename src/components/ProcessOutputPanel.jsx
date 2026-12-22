import React from 'react';
import * as Ink from 'ink';
import PropTypes from 'prop-types';
import { STRINGS } from '../helpers/strings.js';
import { sanitizeTerminalText } from '../helpers/sanitizeTerminalText.js';

const Box = Ink.Box ?? Ink.default?.Box;
const Text = Ink.Text ?? Ink.default?.Text;
const useStdoutHook = Ink.useStdout ?? Ink.default?.useStdout ?? null;

// Default total rows the panel draws, borders included, when the caller does
// not pass a height.
export const DEFAULT_PROCESS_PANEL_HEIGHT = 14;

// Width assumed when the terminal cannot be measured (non-TTY run).
export const DEFAULT_PROCESS_PANEL_WIDTH = 80;

// Eight rows are enough for a bordered panel; below that the borders steal too
// much of the little vertical space left on a short terminal.
const BORDERED_MIN_HEIGHT = 8;

// Columns the rest of the layout consumes: the shell's border(2) + padding(2)
// in the non-compact layout, the panel's border(2) + paddingX(2) when bordered,
// and only the shell border(2) in the compact layout with a borderless panel.
const SHELL_CHROME_COLUMNS = 4;
const BORDERED_PANEL_CHROME_COLUMNS = 4;
const COMPACT_PANEL_CHROME_COLUMNS = 2;

/**
 * Usable content width for the panel: the real terminal width minus the
 * chrome around the text, never below one column.
 *
 * @param {number|undefined} columns - Terminal width
 * @param {boolean} bordered
 * @returns {number}
 */
function contentWidthFor(columns, bordered) {
  const total =
    Number.isFinite(columns) && columns > 0
      ? Math.floor(columns)
      : DEFAULT_PROCESS_PANEL_WIDTH;
  const reserved = bordered
    ? SHELL_CHROME_COLUMNS + BORDERED_PANEL_CHROME_COLUMNS
    : COMPACT_PANEL_CHROME_COLUMNS;
  return Math.max(1, total - reserved);
}

const ACTION_LABELS = {
  up: 'docker compose up -d',
  down: 'docker compose down',
  restart: 'docker compose restart',
  rebuild: 'docker compose build --no-cache',
};

const OPTIONAL_ORDER = ['blank', 'title', 'cwd'];

/**
 * Sanitized text for the render boundary; non-strings become empty text.
 *
 * @param {unknown} value
 * @returns {string}
 */
function safeText(value) {
  if (typeof value !== 'string') return '';
  return sanitizeTerminalText(value) ?? '';
}

/**
 * Sanitize the command(s) to show. A `command` string may join several
 * commands with newlines; it is split BEFORE sanitizing because the sanitizer
 * removes line feeds, which would merge the commands into one row.
 *
 * @param {string|null|undefined} command
 * @param {string[]|undefined} commands
 * @returns {string[]}
 */
function sanitizeCommands(command, commands) {
  if (Array.isArray(commands) && commands.length > 0) {
    return commands
      .filter((entry) => typeof entry === 'string')
      .map((entry) => safeText(entry))
      .filter((entry) => entry.length > 0);
  }
  if (typeof command !== 'string' || command.length === 0) return [];
  return command
    .split('\n')
    .map((entry) => safeText(entry))
    .filter((entry) => entry.length > 0);
}

/**
 * Fit a single row to the content width, truncating by code point (never
 * splitting an emoji or surrogate pair) with a visible ellipsis.
 *
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function fitRow(text, width) {
  if (width <= 0) return '';
  const chars = Array.from(text);
  if (chars.length <= width) return text;
  return `${chars.slice(0, width - 1).join('')}…`;
}

/**
 * Pre-wrap a command line at the content width, codepoint-safe, so it cannot
 * grow the panel by wrapping on its own.
 *
 * @param {string} text
 * @param {number} width
 * @returns {string[]}
 */
function wrapCommand(text, width) {
  if (width <= 0) return [];
  const chars = Array.from(text);
  if (chars.length <= width) return [text];
  const chunks = [];
  for (let index = 0; index < chars.length; index += width) {
    chunks.push(chars.slice(index, index + width).join(''));
  }
  return chunks;
}

/**
 * Mark the last kept chunk of a cut command as incomplete.
 *
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function markCut(text, width) {
  if (width <= 0) return '';
  const chars = Array.from(text);
  if (chars.length < width) return `${text}…`;
  return `${chars.slice(0, width - 1).join('')}…`;
}

/**
 * Enforce the row budget: optional blanks go first, then the title, then the
 * cwd; if required rows still overflow, the lowest-priority rows go last
 * (the key hint and the result line rank highest).
 *
 * @param {Array<Object>} rows
 * @param {number} budget
 * @returns {Array<Object>}
 */
function applyBudget(rows, budget) {
  let output = rows.slice();
  for (const optional of OPTIONAL_ORDER) {
    if (output.length <= budget) break;
    output = output.filter((row) => row.optional !== optional);
  }
  while (output.length > budget) {
    let removeIndex = 0;
    for (let index = 1; index < output.length; index += 1) {
      if ((output[index].priority ?? 0) < (output[removeIndex].priority ?? 0)) {
        removeIndex = index;
      }
    }
    output.splice(removeIndex, 1);
  }
  return output;
}

/**
 * Rows for the confirmation state: title, exact command(s), cwd, action
 * notices and the key hint.
 *
 * @param {Object} options
 * @returns {Array<Object>}
 */
function buildConfirmingRows({
  commands,
  action,
  cwd,
  subjectCount,
  width,
  budget,
}) {
  const compose = STRINGS.projects.compose;
  const commandChunks = [];
  for (const command of commands) {
    for (const chunk of wrapCommand(command, width)) {
      commandChunks.push(chunk);
    }
  }

  const notices = [];
  if (action === 'down') {
    if (Number.isFinite(subjectCount)) {
      notices.push(compose.downSummary(subjectCount));
    }
    notices.push(compose.volumesPreserved);
  } else if (action === 'rebuild') {
    notices.push(compose.rebuildNotice);
  }

  // Notices and the key hint are never given up for commands; if the command
  // text is too long for the room left, keep the first chunks and mark the cut.
  const availableForCommands = Math.max(0, budget - notices.length - 1);
  let keptChunks = commandChunks;
  if (commandChunks.length > availableForCommands) {
    keptChunks = commandChunks.slice(0, availableForCommands);
    if (keptChunks.length > 0) {
      keptChunks[keptChunks.length - 1] = markCut(
        keptChunks[keptChunks.length - 1],
        width
      );
    }
  }

  const rows = [
    {
      text: fitRow(safeText(compose.confirmTitle), width),
      color: 'cyan',
      bold: true,
      optional: 'title',
      priority: 40,
      kind: 'title',
    },
    { text: '', optional: 'blank', priority: 10, kind: 'blank' },
  ];

  for (const chunk of keptChunks) {
    rows.push({
      text: fitRow(safeText(chunk), width),
      color: 'cyan',
      priority: 85,
      kind: 'command',
    });
  }

  if (typeof cwd === 'string' && cwd.length > 0) {
    rows.push({
      text: fitRow(compose.cwd(safeText(cwd)), width),
      dim: true,
      optional: 'cwd',
      priority: 35,
      kind: 'cwd',
    });
  }

  for (const notice of notices) {
    rows.push({
      text: fitRow(safeText(notice), width),
      color: 'yellow',
      priority: 90,
      kind: 'notice',
    });
  }

  rows.push({
    text: fitRow(safeText(compose.confirmKeys), width),
    dim: true,
    priority: 100,
    kind: 'hint',
  });

  return applyBudget(rows, budget);
}

/**
 * Rows for a running process: derived one-line title, dropped-lines marker,
 * newest output lines that fit, and the cancel / cancelling hint.
 *
 * @param {Object} options
 * @returns {Array<Object>}
 */
function buildRunningRows({
  commands,
  lines,
  action,
  projectName,
  linesDropped,
  cancelRequested,
  currentStepArgs,
  width,
  budget,
}) {
  const compose = STRINGS.projects.compose;
  const actionLabel =
    action !== null &&
    typeof action === 'string' &&
    Object.prototype.hasOwnProperty.call(ACTION_LABELS, action)
      ? ACTION_LABELS[action]
      : null;
  const stepArgs =
    Array.isArray(currentStepArgs) && currentStepArgs.length > 0
      ? currentStepArgs.filter((arg) => typeof arg === 'string')
      : [];
  const stepLabel =
    stepArgs.length > 0 ? `docker compose ${stepArgs.join(' ')}` : null;
  const label = stepLabel ?? actionLabel ?? commands[0] ?? '';
  const name = safeText(projectName);
  const titleText =
    label && name ? compose.panelTitle(label, name) : label || name || '';

  const hintText = cancelRequested ? compose.cancelling : compose.runningKeys;
  const hintRow = {
    text: fitRow(safeText(hintText), width),
    color: cancelRequested ? 'yellow' : undefined,
    dim: !cancelRequested,
    priority: 100,
    kind: 'hint',
  };

  const hasDropped = Number.isFinite(linesDropped) && linesDropped > 0;
  const markerRow = hasDropped
    ? {
        text: fitRow(safeText(compose.linesDropped(linesDropped)), width),
        dim: true,
        priority: 80,
        kind: 'marker',
      }
    : null;

  const safeLines = (Array.isArray(lines) ? lines : []).map((line) =>
    fitRow(safeText(line), width)
  );

  const fixedCount = 1 + (markerRow ? 1 : 0);
  let showTitle = titleText.length > 0 && budget >= 1;
  let lineCapacity = budget - fixedCount - (showTitle ? 1 : 0);
  if (lineCapacity < 0 && showTitle) {
    showTitle = false;
    lineCapacity = budget - fixedCount;
  }
  if (lineCapacity < 0) lineCapacity = 0;

  const visibleLines = lineCapacity <= 0 ? [] : safeLines.slice(-lineCapacity);

  const rows = [];
  if (showTitle) {
    rows.push({
      text: fitRow(safeText(titleText), width),
      color: 'green',
      bold: true,
      optional: 'title',
      priority: 40,
      kind: 'title',
    });
  }
  if (markerRow) rows.push(markerRow);
  for (const line of visibleLines) {
    rows.push({ text: line, priority: 70, kind: 'output' });
  }
  rows.push(hintRow);

  return applyBudget(rows, budget);
}

/**
 * Rows for a finished process: result line, newest output lines (verbatim
 * apart from terminal-control sanitization and single-row truncation) and
 * the result key hint.
 *
 * @param {Object} options
 * @returns {Array<Object>}
 */
function buildResultRows({ lines, status, exitCode, width, budget }) {
  const compose = STRINGS.projects.compose;
  let resultText;
  let color;
  if (status === 'done') {
    resultText = compose.done(exitCode ?? 0);
    color = 'green';
  } else if (status === 'failed') {
    resultText = compose.failed(exitCode ?? null);
    color = 'red';
  } else {
    resultText = compose.cancelled;
    color = 'yellow';
  }

  // Finished output is wrapped across rows instead of truncated from the
  // right: the useful reason of a Docker error is at the end of the line. The
  // height budget counts rendered rows and keeps the tail.
  const renderedLines = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    for (const chunk of wrapCommand(safeText(line), width)) {
      renderedLines.push(chunk);
    }
  }
  const lineCapacity = Math.max(0, budget - 2);
  const visibleLines =
    lineCapacity <= 0 ? [] : renderedLines.slice(-lineCapacity);

  const rows = [
    {
      text: fitRow(safeText(resultText), width),
      color,
      bold: true,
      priority: 95,
      kind: 'result',
    },
  ];
  for (const line of visibleLines) {
    rows.push({ text: line, priority: 70, kind: 'output' });
  }
  rows.push({
    text: fitRow(safeText(compose.resultKeys), width),
    dim: true,
    priority: 100,
    kind: 'hint',
  });

  return applyBudget(rows, budget);
}

/**
 * Pure layout for the process panel. Builds at most `height` terminal rows
 * (borders included), choosing the bordered or compact frame from the height
 * and fitting every row to one line.
 *
 * @param {Object} [props]
 * @returns {{ bordered: boolean, width: number, height: number, rows: Array<Object> }|null}
 */
export function layoutProcessPanel({
  command = null,
  commands = [],
  lines = [],
  status = 'idle',
  exitCode = null,
  action = null,
  projectName = null,
  cwd = null,
  subjectCount,
  cancelRequested = false,
  linesDropped = 0,
  currentStepArgs = null,
  columns,
  height = DEFAULT_PROCESS_PANEL_HEIGHT,
} = {}) {
  if (!status || status === 'idle') return null;
  if (
    status !== 'confirming' &&
    status !== 'running' &&
    status !== 'done' &&
    status !== 'failed' &&
    status !== 'cancelled'
  ) {
    return null;
  }

  const totalHeight = Number.isFinite(height)
    ? Math.max(1, Math.floor(height))
    : DEFAULT_PROCESS_PANEL_HEIGHT;
  const bordered = totalHeight >= BORDERED_MIN_HEIGHT;
  const budget = bordered ? Math.max(1, totalHeight - 2) : totalHeight;
  const width = contentWidthFor(columns, bordered);
  const commandList = sanitizeCommands(command, commands);

  let rows;
  if (status === 'confirming') {
    rows = buildConfirmingRows({
      commands: commandList,
      action,
      cwd,
      subjectCount,
      width,
      budget,
    });
  } else if (status === 'running') {
    rows = buildRunningRows({
      commands: commandList,
      lines,
      action,
      projectName,
      linesDropped,
      cancelRequested,
      currentStepArgs,
      width,
      budget,
    });
  } else {
    rows = buildResultRows({ lines, status, exitCode, width, budget });
  }

  return {
    bordered,
    width,
    height: totalHeight,
    rows: rows.slice(0, budget),
  };
}

/**
 * Border colour follows the outcome, so the frame reads at a glance.
 *
 * @param {string} status
 * @returns {string}
 */
function borderColorFor(status) {
  if (status === 'failed') return 'red';
  if (status === 'confirming' || status === 'cancelled') return 'yellow';
  return 'green';
}

/**
 * Shows the execution of a process: exact command(s) before running, live
 * output while it runs and the result afterwards. Reusable for any external
 * process CDD launches. Purely presentational; keys are handled elsewhere.
 *
 * @param {Object} props
 * @param {string|null} [props.command] - Command; newlines separate commands
 * @param {string[]} [props.commands] - Explicit commands, shown instead of splitting `command`
 * @param {string[]} [props.lines] - Sanitized output lines from the runner
 * @param {'idle'|'confirming'|'running'|'done'|'failed'|'cancelled'} props.status
 * @param {number|null} [props.exitCode]
 * @param {'up'|'down'|'restart'|'rebuild'|null} [props.action]
 * @param {string|null} [props.projectName]
 * @param {string|null} [props.cwd]
 * @param {number} [props.subjectCount] - Containers/services affected (down count)
 * @param {boolean} [props.cancelRequested]
 * @param {number} [props.linesDropped]
 * @param {number} [props.height] - Total rows the panel may occupy, borders included
 * @returns {JSX.Element|null}
 */
export function ProcessOutputPanel(props) {
  const stdoutResult = useStdoutHook ? useStdoutHook() : null;
  const realColumns =
    props.columns ?? stdoutResult?.stdout?.columns ?? undefined;
  const layout = layoutProcessPanel({ ...props, columns: realColumns });
  if (!layout) return null;
  const { bordered, rows } = layout;

  return (
    <Box
      flexDirection="column"
      {...(bordered
        ? {
            borderStyle: 'round',
            borderColor: borderColorFor(props.status),
            paddingX: 1,
          }
        : {})}
    >
      {rows.map((row, index) => (
        <Text
          key={`${row.kind}:${index}:${row.text}`}
          color={row.color}
          dimColor={row.dim}
          bold={row.bold}
          wrap="truncate"
        >
          {row.text}
        </Text>
      ))}
    </Box>
  );
}

ProcessOutputPanel.propTypes = {
  command: PropTypes.string,
  commands: PropTypes.arrayOf(PropTypes.string),
  lines: PropTypes.arrayOf(PropTypes.string),
  status: PropTypes.oneOf([
    'idle',
    'confirming',
    'running',
    'done',
    'failed',
    'cancelled',
  ]).isRequired,
  exitCode: PropTypes.number,
  action: PropTypes.oneOf(['up', 'down', 'restart', 'rebuild']),
  projectName: PropTypes.string,
  cwd: PropTypes.string,
  subjectCount: PropTypes.number,
  cancelRequested: PropTypes.bool,
  linesDropped: PropTypes.number,
  currentStepArgs: PropTypes.arrayOf(PropTypes.string),
  columns: PropTypes.number,
  height: PropTypes.number,
};

export default ProcessOutputPanel;
