import React from 'react';
import { Box, Text } from 'ink';
import PropTypes from 'prop-types';
import { STRINGS } from '../helpers/strings.js';
import { sanitizeTerminalText } from '../helpers/sanitizeTerminalText.js';

const STATE_COLORS = {
  up: 'green',
  partial: 'yellow',
  failing: 'red',
  down: 'gray',
  never: 'gray',
};

/**
 * Symbol and colour for a project summary state. Unknown states fall back to
 * the stopped symbol in gray.
 *
 * @param {unknown} state
 * @returns {{ symbol: string, color: string }}
 */
function stateStyle(state) {
  if (
    typeof state !== 'string' ||
    !Object.prototype.hasOwnProperty.call(STATE_COLORS, state)
  ) {
    return { symbol: STRINGS.projects.states.down, color: 'gray' };
  }
  return { symbol: STRINGS.projects.states[state], color: STATE_COLORS[state] };
}

/**
 * Truncate a string by code points so an emoji is never split in half.
 *
 * @param {string} s
 * @param {number} [max=22]
 * @returns {string}
 */
function truncate(s, max = 22) {
  if (!s) return '';
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : s;
}

/**
 * Header row of a project: fold glyph, name and summary.
 *
 * @param {Object} props
 * @param {Object} [props.project] - Project with name
 * @param {Object} [props.summary] - Project summary ({ state, headline })
 * @param {boolean} [props.isSelected=false] - Whether the row is selected
 * @param {boolean} [props.isCollapsed=false] - Whether the project is folded
 * @returns {JSX.Element}
 */
export function ProjectRow({
  project,
  summary,
  isSelected = false,
  isCollapsed = false,
}) {
  const rawName =
    project !== null && typeof project === 'object' ? project.name : '';
  const name = truncate(sanitizeTerminalText(rawName), 22);
  const state = stateStyle(summary?.state);
  const headline = sanitizeTerminalText(summary?.headline ?? '');

  return (
    <Box flexDirection="row" alignItems="center">
      <Box width={2} minWidth={2} justifyContent="flex-end" paddingRight={1}>
        <Text color={isSelected ? 'green' : undefined} wrap="truncate-end">
          {isSelected ? '➤' : ' '}
        </Text>
      </Box>
      <Box flexShrink={0} paddingRight={1}>
        <Text color="gray" wrap="truncate-end">
          {isCollapsed
            ? STRINGS.projects.collapse.collapsed
            : STRINGS.projects.collapse.expanded}
        </Text>
      </Box>
      <Box width={24} flexShrink={0} paddingRight={1}>
        <Text color="cyan" wrap="truncate-end">
          {name}
        </Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} paddingRight={1}>
        <Text color={state.color} wrap="truncate-end">
          {`${state.symbol} ${headline}`}
        </Text>
      </Box>
    </Box>
  );
}

ProjectRow.propTypes = {
  project: PropTypes.shape({
    name: PropTypes.string,
  }),
  summary: PropTypes.shape({
    state: PropTypes.string,
    headline: PropTypes.string,
  }),
  isSelected: PropTypes.bool,
  isCollapsed: PropTypes.bool,
};
