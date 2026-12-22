import React from 'react';
import { Box } from 'ink';
import PropTypes from 'prop-types';
import ContainerRow from './ContainerRow.jsx';
import { serviceNameOf } from '../helpers/projects.js';

/**
 * Service row inside a project: ContainerRow indented and labelled with the
 * Compose service name instead of the longer container name.
 *
 * @param {Object} props
 * @param {Object} [props.container] - Container object
 * @param {Object} [props.verdict] - Health verdict from useContainerHealth
 * @param {Object} [props.stats] - Live stats for the row
 * @param {string} [props.statsError] - Stats error to show next to the state
 * @param {boolean} [props.isSelected=false] - Whether the row is selected
 * @param {boolean} [props.isStale=false] - Whether the data is outdated
 * @param {number} [props.indent=2] - Left indentation of the row
 * @returns {JSX.Element}
 */
export function ServiceRow({
  container,
  verdict,
  stats,
  statsError,
  isSelected = false,
  isStale = false,
  indent = 2,
}) {
  const safeContainer =
    container !== null &&
    typeof container === 'object' &&
    !Array.isArray(container)
      ? container
      : {};
  const displayContainer = {
    ...safeContainer,
    name: serviceNameOf(safeContainer),
  };
  if (typeof displayContainer.id !== 'string') displayContainer.id = '';

  return (
    <Box paddingLeft={indent}>
      <ContainerRow
        container={displayContainer}
        verdict={verdict}
        stats={stats}
        statsError={statsError}
        isSelected={isSelected}
        isStale={isStale}
      />
    </Box>
  );
}

ServiceRow.propTypes = {
  container: PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
    image: PropTypes.string,
    state: PropTypes.string,
    ports: PropTypes.oneOfType([PropTypes.array, PropTypes.string]),
    labels: PropTypes.object,
  }),
  verdict: PropTypes.shape({
    code: PropTypes.string,
    level: PropTypes.string,
    headline: PropTypes.string,
    facts: PropTypes.object,
  }),
  stats: PropTypes.shape({
    cpuPercent: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    memPercent: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  }),
  statsError: PropTypes.string,
  isSelected: PropTypes.bool,
  isStale: PropTypes.bool,
  indent: PropTypes.number,
};
