import React from 'react';
import { Box, Text } from 'ink';
import PropTypes from 'prop-types';
import { ProjectRow } from '../components/ProjectRow.jsx';
import { ServiceRow } from '../components/ServiceRow.jsx';
import MessageFeedback from '../components/MessageFeedback.jsx';
import LogViewer from '../components/LogViewer.jsx';
import { HelpPanel } from '../components/HelpPanel.jsx';
import { useVisibleWindow } from '../hooks/useVisibleWindow.js';
import { useSharedContainerStats } from '../hooks/useSharedContainerStats.js';
import { STRINGS } from '../helpers/strings.js';
import { sanitizeTerminalText } from '../helpers/sanitizeTerminalText.js';

// Stable empty list while the logs panel is open: the stats hook must not
// restart its interval because a fresh [] arrived on every render.
const EMPTY = [];

/**
 * The projects view: Compose projects grouped with their services, the loose
 * containers under their own separator, and the project-level actions. The
 * layout decisions (available rows, help/logs panels) come from the App.
 *
 * @param {Object} props
 * @param {Object} props.controls - Output of useControls
 * @param {Map} props.health - Health verdicts keyed by container id
 * @param {Object} props.connection - Output of useContainers().connection
 * @param {number} props.availableRows - Rows left for the project list
 * @param {boolean} [props.showHelpPanel=false] - Whether the help panel is shown
 * @param {boolean} [props.showLogsPanel=false] - Whether the logs panel is open
 * @param {number} props.helpRows - Height of the help panel
 * @param {number} props.logLines - Log lines the logs panel shows
 * @returns {JSX.Element}
 */
export function ProjectsView({
  controls,
  health,
  connection,
  availableRows,
  showHelpPanel = false,
  showLogsPanel = false,
  helpRows,
  logLines,
}) {
  const projectsState = controls.projects ?? {};
  const rows = Array.isArray(projectsState.rows) ? projectsState.rows : [];

  const selectedProjectRow = controls.selectedProjectRow ?? null;
  const selectedId = selectedProjectRow?.id ?? null;
  const selectedIndex = rows.findIndex(
    (row) => row && row.id != null && row.id === selectedId
  );

  const budget = Number.isFinite(availableRows) ? availableRows : rows.length;
  const { offset, visibleCount, hiddenAbove, hiddenBelow } = useVisibleWindow({
    total: rows.length,
    selectedIndex,
    availableRows: budget,
  });

  const windowed = rows.slice(offset, offset + visibleCount);
  // Only the visible service rows are polled (reusing the shared hook); while
  // the logs panel replaces the list nothing behind it polls.
  const visibleServiceContainers = showLogsPanel
    ? EMPTY
    : windowed
        .filter((row) => row.kind === 'service' && row.container)
        .map((row) => row.container);
  const { stats, errors } = useSharedContainerStats(visibleServiceContainers);

  const messageLine = (
    <MessageFeedback
      message={controls.message}
      color={controls.messageColor}
      singleLine
    />
  );

  if (showLogsPanel) {
    return (
      <>
        <LogViewer
          logs={controls.logs}
          headNotice={controls.logsHead}
          highVolume={controls.logsHighVolume}
          onExit={controls.exitLogs}
          container={
            selectedProjectRow?.kind === 'service'
              ? selectedProjectRow.container
              : null
          }
          height={logLines}
          scrollOffset={controls.logsScrollOffset}
          following={controls.logsFollowing}
          pending={controls.logsPending}
          search={controls.logsSearch}
        />
        {messageLine}
      </>
    );
  }

  return (
    <>
      {connection?.isStale && (
        <Text color="yellow">
          {'⚠ '}
          {STRINGS.connection.staleWarning}
        </Text>
      )}
      {rows.length === 0 ? (
        <Text>{STRINGS.noContainers}</Text>
      ) : (
        <>
          {hiddenAbove > 0 ? (
            <Box flexDirection="row" paddingLeft={1}>
              <Text dimColor>{STRINGS.listWindow.moreAbove(hiddenAbove)}</Text>
            </Box>
          ) : null}
          {windowed.map((row) => {
            if (row.kind === 'project') {
              return (
                <Box key={row.id} flexDirection="row" paddingLeft={1}>
                  <ProjectRow
                    project={row.project}
                    summary={projectsState.summaries?.get?.(row.project?.name)}
                    isSelected={row.id === selectedId}
                    isCollapsed={
                      projectsState.collapsed?.has?.(row.project?.name) ?? false
                    }
                  />
                </Box>
              );
            }
            if (row.kind === 'separator') {
              return (
                <Box key="separator:loose" paddingLeft={1}>
                  <Text dimColor wrap="truncate-end">
                    {`── ${sanitizeTerminalText(row.label ?? '')} ──────`}
                  </Text>
                </Box>
              );
            }
            return (
              <Box key={row.id} flexDirection="row">
                <ServiceRow
                  container={row.container}
                  verdict={health?.get?.(row.container?.id)}
                  stats={stats.get(row.container?.id)}
                  statsError={errors.get(row.container?.id)}
                  isSelected={row.id === selectedId}
                  isStale={Boolean(connection?.isStale)}
                  indent={row.loose ? 1 : 2}
                />
              </Box>
            );
          })}
          {hiddenBelow > 0 ? (
            <Box flexDirection="row" paddingLeft={1}>
              <Text dimColor>{STRINGS.listWindow.moreBelow(hiddenBelow)}</Text>
            </Box>
          ) : null}
        </>
      )}
      <Box paddingLeft={1}>
        <Text dimColor wrap="truncate-end">
          {STRINGS.projects.startNote}
        </Text>
      </Box>
      {showHelpPanel && (
        <HelpPanel
          context={controls.helpContext ?? 'projects'}
          bindings={controls.helpBindings ?? []}
          maxRows={helpRows}
        />
      )}
      {messageLine}
    </>
  );
}

ProjectsView.propTypes = {
  controls: PropTypes.object.isRequired,
  health: PropTypes.instanceOf(Map),
  connection: PropTypes.object,
  availableRows: PropTypes.number,
  showHelpPanel: PropTypes.bool,
  showLogsPanel: PropTypes.bool,
  helpRows: PropTypes.number,
  logLines: PropTypes.number,
};
