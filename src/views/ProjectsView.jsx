import React from 'react';
import { Box, Text } from 'ink';
import PropTypes from 'prop-types';
import { ProjectRow } from '../components/ProjectRow.jsx';
import { ServiceRow } from '../components/ServiceRow.jsx';
import MessageFeedback from '../components/MessageFeedback.jsx';
import LogViewer from '../components/LogViewer.jsx';
import { HelpPanel } from '../components/HelpPanel.jsx';
import { ProcessOutputPanel } from '../components/ProcessOutputPanel.jsx';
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
  processRows,
}) {
  const projectsState = controls.projects ?? {};
  const rows = Array.isArray(projectsState.rows) ? projectsState.rows : [];

  const selectedProjectRow = controls.selectedProjectRow ?? null;
  const selectedId = selectedProjectRow?.id ?? null;
  const selectedIndex = rows.findIndex(
    (row) => row && row.id != null && row.id === selectedId
  );
  const composeRunner = controls.composeRunner ?? controls.compose ?? null;
  const processActive = Boolean(
    composeRunner && composeRunner.status && composeRunner.status !== 'idle'
  );

  const budget = Number.isFinite(availableRows) ? availableRows : rows.length;
  const { offset, visibleCount, hiddenAbove, hiddenBelow } = useVisibleWindow({
    total: rows.length,
    selectedIndex,
    availableRows: budget,
  });

  const windowed = rows.slice(offset, offset + visibleCount);
  // Only the visible service rows are polled (reusing the shared hook); while
  // the logs or process panel replaces the list nothing behind it polls.
  const visibleServiceContainers =
    processActive || showLogsPanel
      ? EMPTY
      : windowed
          .filter((row) => row.kind === 'service' && row.container)
          .map((row) => row.container);
  const { stats, errors } = useSharedContainerStats(visibleServiceContainers);

  if (processActive) {
    const selectedProject =
      selectedProjectRow?.kind === 'project'
        ? (selectedProjectRow.project ?? null)
        : null;
    const containerCount = Array.isArray(selectedProject?.containers)
      ? selectedProject.containers.length
      : 0;
    const serviceCount = Array.isArray(selectedProject?.services)
      ? selectedProject.services.length
      : 0;
    const subjectCount =
      containerCount > 0
        ? containerCount
        : serviceCount > 0
          ? serviceCount
          : undefined;

    return (
      <ProcessOutputPanel
        command={composeRunner.command}
        commands={composeRunner.commands}
        lines={composeRunner.lines}
        status={composeRunner.status}
        exitCode={composeRunner.exitCode}
        action={composeRunner.action}
        projectName={composeRunner.projectName}
        cwd={composeRunner.cwd}
        subjectCount={subjectCount}
        cancelRequested={composeRunner.cancelRequested}
        linesDropped={composeRunner.linesDropped}
        currentStepArgs={composeRunner.currentStepArgs}
        height={processRows}
      />
    );
  }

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
          container={controls.logsContainer ?? null}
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
          {windowed.map((row, index) => {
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
            if (row.kind === 'project-detail') {
              const project = row.project ?? {};
              const file =
                project.file && typeof project.file === 'object'
                  ? project.file
                  : null;
              const filename = sanitizeTerminalText(
                typeof file?.filename === 'string'
                  ? file.filename
                  : typeof file?.path === 'string'
                    ? file.path
                    : typeof project.file === 'string'
                      ? project.file
                      : ''
              );
              const error =
                typeof project.error === 'string' && project.error.length > 0
                  ? sanitizeTerminalText(project.error)
                  : null;
              const count = Array.isArray(project.services)
                ? project.services.length
                : 0;
              const detail =
                error !== null
                  ? STRINGS.projects.diskDetail.error(filename, error)
                  : STRINGS.projects.diskDetail.services(filename, count);
              return (
                <Box
                  key={`project-detail:${index}`}
                  paddingLeft={3}
                  flexDirection="row"
                >
                  <Text dimColor wrap="truncate-end">
                    {sanitizeTerminalText(detail)}
                  </Text>
                </Box>
              );
            }
            if (row.kind === 'separator') {
              return (
                <Box key={`separator:${index}`} paddingLeft={1}>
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
      {controls.composeUnavailable ? (
        <>
          <Box paddingLeft={1}>
            <Text color="yellow" wrap="truncate-end">
              {STRINGS.projects.compose.unavailable}
            </Text>
          </Box>
          <Box paddingLeft={1}>
            <Text dimColor wrap="truncate-end">
              {STRINGS.projects.compose.unavailableHint}
            </Text>
          </Box>
        </>
      ) : controls.projectFileUnavailable ? (
        <Box paddingLeft={1}>
          <Text color="yellow" wrap="truncate-end">
            {STRINGS.projects.compose.fileUnavailable}
          </Text>
        </Box>
      ) : null}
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
  processRows: PropTypes.number,
};

export default ProjectsView;
