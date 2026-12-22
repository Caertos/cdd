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

const COMPOSE_SUBCOMMANDS = new Set([
  'up',
  'down',
  'restart',
  'build',
  'config',
  'ps',
  'logs',
  'pull',
  'push',
  'run',
  'exec',
  'start',
  'stop',
  'rm',
  'create',
  'cp',
  'images',
  'top',
  'version',
  'ls',
  'kill',
  'pause',
  'unpause',
  'port',
  'scale',
  'watch',
  'events',
  'wait',
  'attach',
  'publish',
  'stats',
  'commit',
  'convert',
  'alpha',
  'deploy',
  'bridge',
]);

const COMPOSE_OPTIONS_WITH_VALUE = new Set([
  '-f',
  '--file',
  '-p',
  '--project-name',
  '--project-directory',
  '--env-file',
  '--profile',
  '--ansi',
  '--progress',
  '--parallel',
  '--log-level',
]);

/**
 * Split a displayed command into tokens, keeping double-quoted paths (with
 * spaces) as one token and preserving the original quotes.
 *
 * @param {string} command
 * @returns {string[]}
 */
function splitCommandTokens(command) {
  const tokens = [];
  let current = '';
  let inQuotes = false;
  let escaped = false;
  for (const char of Array.from(command)) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === '\\' && inQuotes) {
      current += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      current += char;
      continue;
    }
    if (!inQuotes && /\s/.test(char)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Index of the Compose subcommand token (up, down, build, ...), skipping the
 * docker / compose prefix and global option values such as -f paths.
 *
 * @param {string[]} tokens
 * @returns {number} -1 when the command has no recognizable subcommand
 */
function findComposeSubcommandIndex(tokens) {
  let start = 0;
  if (tokens[0] === 'docker' && tokens[1] === 'compose') start = 2;
  else if (tokens[0] === 'docker-compose') start = 1;
  let index = start;
  let fallback = -1;
  while (index < tokens.length) {
    const token = tokens[index];
    if (COMPOSE_OPTIONS_WITH_VALUE.has(token)) {
      index += 2;
      continue;
    }
    if (token.startsWith('-')) {
      index += 1;
      continue;
    }
    if (COMPOSE_SUBCOMMANDS.has(token)) return index;
    if (fallback === -1) fallback = index;
    index += 1;
  }
  return fallback;
}

/**
 * Whether a token looks like a path argument (absolute or containing slashes).
 *
 * @param {string} token
 * @returns {boolean}
 */
function isPathLikeToken(token) {
  const inner =
    token.length >= 2 && token.startsWith('"') && token.endsWith('"')
      ? token.slice(1, -1)
      : token;
  return inner.includes('/') || inner.includes('\\');
}

/**
 * Abbreviate the middle of a path token with an ellipsis, preserving the
 * path start and its basename (or tail) plus surrounding double quotes.
 *
 * @param {string} token
 * @param {number} maxChars
 * @returns {string}
 */
function shortenPathToken(token, maxChars) {
  const chars = Array.from(token);
  if (chars.length <= maxChars) return token;
  if (maxChars <= 0) return '';
  const quoted =
    token.length >= 2 && token.startsWith('"') && token.endsWith('"');
  const innerChars = quoted ? Array.from(token.slice(1, -1)) : chars;
  const reserve = quoted && maxChars >= 3 ? 2 : 0;
  const available = maxChars - reserve;
  if (available <= 1) {
    if (maxChars <= 1) return '…';
    return `${innerChars[0] ?? ''}…`;
  }
  const inner = innerChars.join('');
  const slash = inner.lastIndexOf('/');
  const basename = slash >= 0 ? Array.from(inner.slice(slash + 1)) : [];
  const dirChars = slash >= 0 ? Array.from(inner.slice(0, slash)) : innerChars;
  if (basename.length > 0 && basename.length + 2 <= available) {
    const headLength = available - basename.length - 2;
    if (headLength >= 1) {
      const head = dirChars.slice(0, headLength).join('');
      const result = `${head}…/${basename.join('')}`;
      return quoted ? `"${result}"` : result;
    }
  }
  const keep = available - 1;
  if (keep <= 0) return quoted ? '"…"' : '…';
  const startLength = Math.max(1, Math.ceil(keep / 2));
  const endLength = keep - startLength;
  const start = innerChars.slice(0, startLength).join('');
  const end = endLength > 0 ? innerChars.slice(-endLength).join('') : '';
  const result = `${start}…${end}`;
  return quoted ? `"${result}"` : result;
}

/**
 * Keep the start of a string and mark the truncation with an ellipsis.
 *
 * @param {string} text
 * @param {number} maxChars
 * @returns {string}
 */
function fitStartWithEllipsis(text, maxChars) {
  if (maxChars <= 0) return '';
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  if (maxChars === 1) return '…';
  return `${chars.slice(0, maxChars - 1).join('')}…`;
}

/**
 * Generic middle truncation for commands without a recognizable subcommand.
 *
 * @param {string} text
 * @param {number} maxChars
 * @returns {string}
 */
function fitMiddleWithEllipsis(text, maxChars) {
  if (maxChars <= 0) return '';
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  if (maxChars === 1) return '…';
  const keep = maxChars - 1;
  const startLength = Math.max(1, Math.ceil(keep / 2));
  const endLength = keep - startLength;
  const start = chars.slice(0, startLength).join('');
  const end = endLength > 0 ? chars.slice(-endLength).join('') : '';
  return `${start}…${end}`;
}

/**
 * Abbreviate a displayed command to fit `maxChars`: keep the subcommand and
 * its options intact at the end, shorten long path arguments in the prefix,
 * and fall back to keeping the prefix start and the intact suffix separated
 * by an ellipsis.
 *
 * @param {string} command
 * @param {number} maxChars
 * @returns {string}
 */
function abbreviateCommand(command, maxChars) {
  if (!Number.isFinite(maxChars) || maxChars <= 0) return '';
  if (Array.from(command).length <= maxChars) return command;
  const tokens = splitCommandTokens(command);
  const subIndex = findComposeSubcommandIndex(tokens);
  if (subIndex <= 0 || subIndex >= tokens.length) {
    return fitMiddleWithEllipsis(command, maxChars);
  }
  const prefixTokens = tokens.slice(0, subIndex);
  const suffix = tokens.slice(subIndex).join(' ');
  const suffixLength = Array.from(suffix).length;
  if (suffixLength >= maxChars) {
    return fitMiddleWithEllipsis(suffix, maxChars);
  }
  const maxPrefix = maxChars - suffixLength - 1;

  const pathIndices = [];
  for (let index = 0; index < prefixTokens.length; index += 1) {
    if (isPathLikeToken(prefixTokens[index])) pathIndices.push(index);
  }
  if (pathIndices.length > 0) {
    const pathIndexSet = new Set(pathIndices);
    const nonPathLength = prefixTokens.reduce(
      (sum, token, index) =>
        sum + (pathIndexSet.has(index) ? 0 : Array.from(token).length),
      0
    );
    const spaces = Math.max(0, prefixTokens.length - 1);
    const pathBudget = maxPrefix - nonPathLength - spaces;
    if (pathBudget >= pathIndices.length) {
      let remaining = pathBudget;
      const assignments = new Map();
      for (let k = 0; k < pathIndices.length; k += 1) {
        const tokenIndex = pathIndices[k];
        const count = pathIndices.length - k;
        const share = Math.floor(remaining / count);
        const originalLength = Array.from(prefixTokens[tokenIndex]).length;
        const target = Math.max(1, Math.min(originalLength, share));
        assignments.set(tokenIndex, target);
        remaining -= target;
      }
      const shortenedPrefix = prefixTokens
        .map((token, index) =>
          assignments.has(index)
            ? shortenPathToken(token, assignments.get(index))
            : token
        )
        .join(' ');
      const candidate = `${shortenedPrefix} ${suffix}`;
      if (Array.from(candidate).length <= maxChars) return candidate;
    }
  }

  const shownTokens = [];
  for (const token of prefixTokens) {
    const next = [...shownTokens, token].join(' ');
    if (Array.from(next).length + 2 <= maxPrefix) shownTokens.push(token);
    else break;
  }
  const prefixPart =
    shownTokens.length > 0
      ? `${shownTokens.join(' ')} …`
      : fitStartWithEllipsis(prefixTokens[0] ?? '', maxPrefix);
  return `${prefixPart} ${suffix}`;
}

/**
 * Spread the available command rows among the commands, giving every command
 * at least one row and then feeding the commands that need more rows most.
 *
 * @param {string[]} commands
 * @param {number} availableRows
 * @param {number} width
 * @returns {number[]}
 */
function allocateCommandRows(commands, availableRows, width) {
  const natural = commands.map((command) =>
    Math.max(1, wrapCommand(command, width).length)
  );
  const total = natural.reduce((sum, count) => sum + count, 0);
  if (availableRows <= 0 || commands.length === 0) return [];
  if (total <= availableRows) return natural;
  const allocations = new Array(commands.length).fill(1);
  let remaining = availableRows - commands.length;
  while (remaining > 0) {
    let bestIndex = -1;
    let bestDeficit = 0;
    for (let index = 0; index < commands.length; index += 1) {
      const deficit = natural[index] - allocations[index];
      if (deficit > bestDeficit) {
        bestDeficit = deficit;
        bestIndex = index;
      }
    }
    if (bestIndex === -1) break;
    allocations[bestIndex] += 1;
    remaining -= 1;
  }
  return allocations;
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
  const notices = [];
  if (action === 'down') {
    if (Number.isFinite(subjectCount)) {
      notices.push(compose.downSummary(subjectCount));
    }
    notices.push(compose.volumesPreserved);
  } else if (action === 'rebuild') {
    notices.push(compose.rebuildNotice);
  }

  // Notices and the key hint are never given up for commands. Spread the
  // remaining rows among the commands; never drop the second command, and
  // abbreviate long path arguments in the middle when a command needs more
  // rows than it was given. Commands that already fit stay exact.
  const availableForCommands = Math.max(0, budget - notices.length - 1);
  let commandRows = [];
  if (commands.length > 0 && availableForCommands > 0) {
    if (commands.length > availableForCommands) {
      const chunks = [];
      for (const command of commands) {
        for (const chunk of wrapCommand(command, width)) chunks.push(chunk);
      }
      commandRows = chunks.slice(0, availableForCommands);
      if (commandRows.length > 0) {
        commandRows[commandRows.length - 1] = markCut(
          commandRows[commandRows.length - 1],
          width
        );
      }
    } else {
      const allocations = allocateCommandRows(
        commands,
        availableForCommands,
        width
      );
      for (let index = 0; index < commands.length; index += 1) {
        const command = commands[index];
        const rowsForCommand = allocations[index] ?? 1;
        const natural = wrapCommand(command, width);
        const rendered =
          natural.length <= rowsForCommand
            ? command
            : abbreviateCommand(command, rowsForCommand * width);
        const chunks = wrapCommand(rendered, width);
        commandRows.push(...chunks.slice(0, rowsForCommand));
      }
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

  for (const chunk of commandRows) {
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
