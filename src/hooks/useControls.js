import React from 'react';
import { useInput } from 'ink';
import { useContainerActions } from './creation/useContainerActions.js';
import { useContainerCreation } from './creation/useContainerCreation.js';
import { useLogsViewer } from './creation/useLogsViewer.js';
import { useContainerSelection } from './navigation/useContainerSelection.js';
import { useDebugLogs } from './debug/useDebugLogs.js';
import { useEraseConfirmation } from './useEraseConfirmation.js';
import { useConfirmation } from './useConfirmation.js';
import { useExitHandler } from './useExitHandler.js';
import { useShellMode } from './useShellMode.js';
import { initialLogRequest } from '../helpers/logBuffer.js';
import {
  getLogsStream,
  getLogsChunk,
} from '../helpers/dockerService/serviceComponents/containerLogs.js';
import {
  getContainerDetails,
  getImageEnv,
} from '../helpers/dockerService/serviceComponents/containerInspect.js';
import { createContainer as svcCreateContainer } from '../helpers/dockerService/serviceComponents/containerActions.js';
import { buildContainerOptions } from '../helpers/containerOptionsBuilder.js';
import {
  containerToCreationValues,
  applyFix,
} from '../helpers/diagnostics/prefill.js';
import { hostPortsOf } from '../helpers/portUtils.js';
import { withContext, shortReason } from '../helpers/errorMessage.js';
import { DB_IMAGES } from '../helpers/constants.js';
import { STRINGS } from '../helpers/strings.js';
import { useContainerListView } from './useContainerListView.js';
import { useDiagnostics } from './useDiagnostics.js';
import { useViewRouter } from './useViewRouter.js';
import { useProjects } from './useProjects.js';
import { useComposeRunner } from './useComposeRunner.js';
import {
  checkComposeAvailability,
  resolveComposeTarget,
} from '../helpers/composeService.js';
import { serviceNameOf } from '../helpers/projects.js';
import {
  filterActionable,
  applyToContainers,
} from '../helpers/batchActions.js';
import { sanitizeTerminalText } from '../helpers/sanitizeTerminalText.js';
import {
  getActiveContext,
  getBindings,
  resolveKey,
} from '../helpers/keymap.js';

// No-op launcher stub so tests and callers without a real launcher keep
// working: `canLaunch: false` hides the S key and every transition is inert.
const NOOP_LAUNCHER = {
  canLaunch: false,
  status: 'idle',
  start: () => {},
  confirm: () => {},
  cancelWait: () => {},
  keepWaiting: () => {},
  reset: () => {},
};

// Module-level so its identity is stable: every test and caller that does not
// pass an updater gets the same inert object and the keymap stays closed.
const NO_UPDATER = {
  status: 'idle',
  openConfirm() {},
  confirm() {},
  cancel() {},
  acknowledge() {},
};

/**
 * Docker states on which `stop` has nothing left to do: the container is not
 * running, so the call can only come back with a message. Docker reports these
 * in `state` (lower-case, copied verbatim by containerList.js); `status` is its
 * display string and is only consulted for shapes that carry it alone.
 */
const NOT_STOPPABLE_STATES = ['exited', 'stopped', 'created'];

// Principal hook to manage user inputs and control the app state
/** The fix creates the replacement stopped; say how to start it. */
function startHint(replacement) {
  return replacement
    ? ` ${replacement} is stopped — select it and press [i] to start it.`
    : '';
}

/** " | Ports: 80→80/tcp, ..." suffix for the success message, or ''. */
function formatPortsMessage(ports) {
  if (!ports?.length) return '';
  return (
    ' | Ports: ' +
    ports
      .map((p) => `${p.hostPort}→${p.containerPort}/${p.protocol}`)
      .join(', ')
  );
}

/** D24: true unless the container is known to be in a non-stoppable state. */
function isStoppable(container) {
  return (
    !NOT_STOPPABLE_STATES.includes(container?.state) &&
    !NOT_STOPPABLE_STATES.includes(container?.status)
  );
}

/** True when suggestions or Hub results are open in the wizard. */
function hasOpenList(creation) {
  return (
    creation.suggestions.length > 0 || (creation.hubResults ?? []).length > 0
  );
}

/** Colour of the message line for an update-flow status. */
function updateColorFor(status) {
  if (status === 'updated') return 'green';
  if (status === 'failed') return 'red';
  return 'yellow';
}

/** Message-line text builders per update status; absent for other states. */
function updateMessageFor(updater) {
  const { status, current, latest, method, exitCode } = updater;
  return {
    confirming: () => STRINGS.update.confirm(current, latest, method.display),
    updating: () => STRINGS.update.updating,
    updated: () => STRINGS.update.updated(latest),
    failed: () => STRINGS.update.failed(exitCode, method.display),
  }[status];
}

/** Text shown by the U key when the app cannot update itself. */
function manualUpdateText(updater) {
  if (updater.method?.kind === 'npx') {
    return STRINGS.update.npx(updater.method.display);
  }
  return STRINGS.update.manual(updater.latest, updater.method?.display ?? '');
}

/** Controls inputs that tests can override, with their defaults. */
function resolveOverrides(overrides) {
  return {
    connection: overrides.connection ?? null,
    launcher: overrides.launcher ?? NOOP_LAUNCHER,
    updater: overrides.updater ?? NO_UPDATER,
    health: overrides.health ?? new Map(),
    // Inspect data that useContainerHealth already fetched. Kept because the
    // profile-based diagnostic rules need Config.Env, and re-inspecting here
    // would double the Docker calls for no new information.
    details: overrides.details ?? new Map(),
  };
}

/**
 * Main hook that wires user input, creation, actions and logs viewing.
 * It coordinates the modular hooks and exposes a compact API consumed by the App.
 *
 * @param {Array<Object>} containers - Current list of Docker containers
 * @param {Object} [overrides] - Test hooks and optional connection state
 * @param {Object} [overrides.connection] - Docker connection state from useContainers
 * @param {Map<string, import('../helpers/health.js').HealthVerdict>} [overrides.health]
 *   - Health verdicts by container id. Lived here rather than in App so the
 *   diagnosis and the F key read the same one instead of each owning a hook.
 * @param {Map<string, import('../helpers/dockerService/serviceComponents/containerInspect.js').ContainerDetails>} [overrides.details]
 *   - The inspect data useContainerHealth already fetched, for the rules that
 *   need Config.Env.
 * @param {Object} [overrides.updater] - Update flow from useUpdateCheck; a
 *   silent idle stub when absent, so U stays hidden.
 * @returns {Object} controls - API for the App component
 */
export function useControls(containers = [], overrides = {}) {
  const { connection, launcher, updater, health, details } =
    resolveOverrides(overrides);
  // Called unconditionally: the active top-level view is part of the keymap
  // context, so every render needs it.
  const router = useViewRouter();
  const [creatingContainer, setCreatingContainer] = React.useState(false);
  const [showHelp, setShowHelp] = React.useState(false);
  // The failed container a recreation supersedes, pending a yes/no.
  const [pendingCleanup, setPendingCleanup] = React.useState(null);
  // Set by the F key, consumed by onCreate: the fix may rename the new
  // container to keep this one.
  const supersededRef = React.useRef(null);
  // True while a fix is being prepared, so a second F cannot interleave.
  const fixInFlightRef = React.useRef(false);
  const lastCreationRef = React.useRef(null);
  // True while a project batch is running: only one batch at a time.
  const projectBatchRef = React.useRef(false);

  // — Modular hooks —
  // No props to pass: the hook stopped reading `containers` when the callers
  // below it moved to the container object, and this call site has no
  // `onAction` either — the list refreshes on its own polling loop.
  const actions = useContainerActions();
  const shellMode = useShellMode();

  const creation = useContainerCreation({
    onCreate: async ({ imageName, containerName, portInput, envInput }) => {
      const options = buildContainerOptions({
        imageName,
        containerName,
        portInput,
        envInput,
      });
      lastCreationRef.current = {
        imageName,
        containerName,
        portInput,
        envInput,
        options,
      };
      actions.setTimedMessage(`Creating container ${imageName}...`, 'yellow');
      try {
        const { id, ports } = await svcCreateContainer(imageName, options);
        const portMsg = formatPortsMessage(ports);
        const superseded = supersededRef.current;
        supersededRef.current = null;
        if (superseded) {
          // Never deleted without an answer: that container may hold something
          // the user has not looked at yet.
          setPendingCleanup({
            ...superseded,
            replacement: containerName || id,
          });
          // Persistent, not timed: the question must stay until it is answered
          // or something else disarms it.
          actions.setPersistentMessage(
            `Created ${containerName || id}. Delete ${superseded.name}, the container that failed? [y] Yes  [n] No`
          );
        } else {
          actions.setTimedMessage(`Created container ${id}${portMsg}`, 'green');
        }
      } catch (err) {
        // Nothing was created, so there is no replacement to ask about. Left
        // armed, a later plain creation would end up offering to delete a
        // container it had nothing to do with.
        supersededRef.current = null;
        setPendingCleanup(null);
        actions.setTimedMessage(
          withContext('Error creating container', err.message),
          'red'
        );
      } finally {
        setCreatingContainer(false);
      }
    },
    onCancel: () => {
      supersededRef.current = null;
      setCreatingContainer(false);
    },
    dbImages: DB_IMAGES,
  });

  const logsViewer = useLogsViewer();
  // Filter and order live here, not in App: the filter opens with a key and
  // keys are dispatched in this hook (§4 bis). The selection below reads the
  // same `view.visible`, so a highlighted index can never point at a row the
  // user is not looking at. Reordering is safe because the selection is
  // anchored to the container id, not the slot.
  const view = useContainerListView(containers, { health });
  const selection = useContainerSelection(view.visible);
  // Projects derive from the same container list: no Docker request here.
  // Rows without an id (the loose separator) are not selectable.
  const projectState = useProjects(containers, health, {
    active: router.view === 'projects',
  });
  const projectSelectableRows = React.useMemo(
    () => projectState.rows.filter((row) => row && row.id != null),
    [projectState.rows]
  );
  const projectSelection = useContainerSelection(projectSelectableRows);
  const selectedProjectRow = projectSelection.selectedContainer;

  // — Compose availability and validation of the selected project —
  const selectedProject =
    selectedProjectRow?.kind === 'project'
      ? (selectedProjectRow.project ?? null)
      : null;
  // Stable identity key: the 3 s container poll recreates project objects
  // with the same raw fields, and target validation touches the filesystem.
  const selectedProjectKey = React.useMemo(() => {
    if (!selectedProject) return '';
    const text = (value) => (typeof value === 'string' ? value : '');
    const list = (value) => (Array.isArray(value) ? value.join('\u0000') : '');
    const file =
      selectedProject.file && typeof selectedProject.file === 'object'
        ? selectedProject.file
        : null;
    return [
      text(selectedProject.source),
      text(selectedProject.identity),
      text(selectedProject.name),
      text(selectedProject.projectName),
      text(selectedProject.workingDir),
      list(selectedProject.configFiles),
      list(selectedProject.environmentFiles),
      file
        ? text(file.path)
        : typeof selectedProject.file === 'string'
          ? selectedProject.file
          : '',
      file ? text(file.dir) : '',
      file ? text(file.projectName) : '',
    ].join('\u0001');
  }, [selectedProject]);

  const [composeAvailability, setComposeAvailability] = React.useState({
    available: null,
    version: null,
    kind: null,
  });
  const composeAvailabilityRef = React.useRef(composeAvailability);
  composeAvailabilityRef.current = composeAvailability;

  React.useEffect(() => {
    if (router.view !== 'projects') return undefined;
    let cancelled = false;
    checkComposeAvailability()
      .then((next) => {
        if (cancelled || !next || typeof next !== 'object') return;
        const normalized = {
          available: next.available === true,
          version: next.version ?? null,
          kind: next.kind ?? null,
        };
        setComposeAvailability((previous) =>
          previous.available === normalized.available &&
          previous.version === normalized.version &&
          previous.kind === normalized.kind
            ? previous
            : normalized
        );
      })
      .catch(() => {
        if (cancelled) return;
        setComposeAvailability((previous) =>
          previous.available === false &&
          previous.version === null &&
          previous.kind === null
            ? previous
            : { available: false, version: null, kind: null }
        );
      });
    return () => {
      cancelled = true;
    };
  }, [router.view]);

  const composeTarget = React.useMemo(() => {
    if (!selectedProject) return null;
    return resolveComposeTarget(selectedProject);
  }, [selectedProjectKey]);

  const composeUnavailable = composeAvailability.available === false;
  const projectComposeReady =
    composeAvailability.available === true && Boolean(composeTarget?.ok);
  const projectFileUnavailable =
    selectedProjectRow?.kind === 'project' &&
    composeAvailability.available === true &&
    !projectComposeReady;
  const projectsNoticeLines = composeUnavailable
    ? 2
    : projectFileUnavailable
      ? 1
      : 0;

  const composeRunner = useComposeRunner({
    getKind: () => composeAvailabilityRef.current?.kind ?? 'plugin',
    onFinished: () => {
      connection?.retry?.();
      projectState.refreshDiskProjects();
    },
  });

  const debugLogs = useDebugLogs();

  const selectedContainer = selection.selectedContainer;
  const selectedVerdict = selectedContainer
    ? (health.get(selectedContainer.id) ?? null)
    : null;
  // One diagnosis for the panel and for the F key, so the log is read once.
  const diagnostics = useDiagnostics(
    selectedContainer,
    selectedVerdict,
    selectedContainer ? (details.get(selectedContainer.id) ?? null) : null
  );
  const canFix = Boolean(diagnostics.diagnosis?.fix);
  // D24: computed once, here, so the keymap predicate only has to read a name.
  // A missing container yields true: `hasSelection` already hides the key, and
  // guessing 'not stoppable' from absent data would take the key away.
  const canStop = isStoppable(selectedContainer);

  // Allow overrides for testability (e.g. injecting a mock triggerHubSearch)
  const triggerHubSearch =
    overrides.triggerHubSearch ?? creation.triggerHubSearch;
  const isSearchingHub = overrides.isSearchingHub ?? creation.isSearchingHub;
  const insertNextSuggestedEnv =
    overrides.insertNextSuggestedEnv !== undefined
      ? overrides.insertNextSuggestedEnv
      : creation.insertNextSuggestedEnv;

  const eraseConfirmation = useEraseConfirmation({
    onConfirm: () => {
      actions.handleAction({
        actionFn: async (id) => await actions.removeContainer(id),
        actionLabel: 'Erasing',
        actionVerb: 'erase',
        container: selection.selectedContainer,
      });
      actions.setMessageColor('yellow');
    },
    onCancel: () => {
      actions.setMessage('');
      actions.setMessageColor('');
    },
  });

  // Discard confirmation for wizard Esc on step 0 with data
  const backHintShownRef = React.useRef(false);
  const discardConfirmation = useConfirmation({
    onConfirm: () => {
      creation.cancelCreation();
      setCreatingContainer(false);
    },
    onCancel: () => {
      // Return to wizard — message will be recalculated on next render
    },
  });

  // Quit confirmation
  const quitConfirmation = useConfirmation({
    onConfirm: () => exitHandler.handleExitCommand('q'),
    onCancel: () => {
      actions.setMessage('');
      actions.setMessageColor('');
    },
  });

  // Is the message line currently owned by something that must survive?
  // The wizard writes its own message while it is open, and each of the three
  // yes/no questions owns the line until it is answered.
  const questionOnScreen =
    creatingContainer ||
    eraseConfirmation.confirmErase ||
    quitConfirmation.active ||
    discardConfirmation.active ||
    pendingCleanup !== null;

  // The selection pulse is true for exactly one commit (see
  // useContainerSelection), so the only place that can observe it is an effect
  // running during that commit. This one is declared after the selection hook,
  // so React runs it in that same commit.
  const pendingLostSelectionRef = React.useRef(false);

  /**
   * Turn the lost-selection pulse into something the user can read.
   *
   * What it does when the message line is busy: it waits. An erase question, a
   * cleanup question, a quit question and the wizard all own that line, and
   * principle 1 says a question is never overwritten — a warning that erases
   * "Are you sure you want to erase this container? (y/n)" would leave the
   * user pressing `y` at a question they can no longer read. Ordinary feedback
   * ("Stopping container...", a success line) is not guarded: it expires on its
   * own, and a transient note is a cheap thing to replace. The pulse is a
   * pulse, so it cannot simply be dropped when a question is up: the flag is
   * latched in a ref and released the moment the line is free again.
   *
   * Yellow, not red: red in this app means an operation failed, and nothing
   * failed here. The notice is that the thing under the highlight is not the
   * thing that was picked.
   */
  React.useEffect(() => {
    if (selection.lostSelection) {
      pendingLostSelectionRef.current = true;
    }
    if (!pendingLostSelectionRef.current || questionOnScreen) {
      return;
    }
    pendingLostSelectionRef.current = false;
    actions.setTimedMessage(STRINGS.selection.lostTarget, 'yellow', 4000);
  }, [selection.lostSelection, questionOnScreen, actions]);

  /** Show the "Esc now goes back" hint once per wizard session. */
  const showBackHintOnce = React.useCallback(() => {
    if (backHintShownRef.current) return;
    backHintShownRef.current = true;
    creation.setMessage(
      'Esc now goes back one step — to cancel, press Esc from the first step'
    );
    creation.setMessageColor('cyan');
  }, [creation]);

  /**
   * Pipe container logs into the viewer. The buffer applies the retention
   * policy; this only chooses how much to replay first.
   * @param {string} containerId - Container identifier used by Docker.
   * @param {number|'all'} [tail] - Lines to replay first (default: the running tail).
   */
  const startLogsStream = React.useCallback(
    (containerId, tail) => {
      // Re-opening replaces any previous stream, so reopening the viewer
      // ten times leaves zero live streams (D9).
      logsViewer.stopLogsStream();
      logsViewer.logsStreamRef.current = getLogsStream(
        containerId,
        (data) => logsViewer.appendLogs(data.split('\n').filter(Boolean)),
        () => {},
        (err) => logsViewer.appendLogs([`Error: ${err.message}`]),
        { tail }
      );
    },
    [logsViewer]
  );

  const exitHandler = useExitHandler({
    onBeforeExit: () => {
      composeRunner.dispose();
      actions.setMessage('Exiting...');
      actions.setMessageColor('yellow');
      logsViewer.closeLogs();
      debugLogs.setShowDebugLogs(false);
    },
  });

  // Computed in render so the memo below depends on their values rather than on
  // the creation methods, which are new functions on every render.
  const hasActiveList = hasOpenList(creation);
  const isSecretField = creation.isCurrentFieldSecret();
  const hasSecrets = creation.hasSecretsInEnv();

  // Derive UI state for the keymap context
  const uiState = React.useMemo(
    () => ({
      confirmErase: eraseConfirmation.confirmErase,
      confirmDiscard: discardConfirmation.active,
      confirmQuit: quitConfirmation.active,
      showHelp,
      showLogs: logsViewer.showLogs,
      logSearchOpen: logsViewer.search.open,
      logsCanLoadEarlier: logsViewer.canLoadEarlier,
      isFiltering: view.isFiltering,
      creatingContainer,
      hasActiveList,
      showDebugLogs: debugLogs.showDebugLogs,
      hasSelection: Boolean(selection.selectedContainer),
      wizardStep: creation.step,
      isSecretField,
      hasSecrets,
      disconnected: connection?.status === 'error' && containers.length === 0,
      canLaunch: launcher.canLaunch,
      launchStatus: launcher.status,
      canFix,
      canStop,
      confirmCleanup: pendingCleanup !== null,
      updateStatus: updater.status,
      updateConfirming: updater.status === 'confirming',
      view: router.view,
      projectHasSelection: Boolean(selectedProjectRow),
      projectHasProject: selectedProjectRow?.kind === 'project',
      projectHasService: selectedProjectRow?.kind === 'service',
      composeStatus: composeRunner.status,
      projectComposeReady,
    }),
    [
      router.view,
      selectedProjectRow,
      eraseConfirmation.confirmErase,
      discardConfirmation.active,
      quitConfirmation.active,
      showHelp,
      logsViewer.showLogs,
      logsViewer.search.open,
      logsViewer.canLoadEarlier,
      view.isFiltering,
      creatingContainer,
      hasActiveList,
      creation.step,
      isSecretField,
      hasSecrets,
      debugLogs.showDebugLogs,
      selection.selectedContainer,
      containers.length,
      connection?.status,
      launcher.canLaunch,
      launcher.status,
      canFix,
      canStop,
      pendingCleanup,
      updater.status,
      composeRunner.status,
      projectComposeReady,
    ]
  );

  const context = getActiveContext(uiState);
  // Not memoised on purpose. getBindings() filters and sorts at most a dozen
  // bindings, and uiState is a fresh object every render, so a dependency that
  // tracked it would rebuild the array anyway — the memo would only look like
  // an optimisation. An earlier version of this file claimed otherwise.
  const keymapBindings = getBindings(context, uiState);

  // The help panel describes the screen it was opened from, not itself. Without
  // this, pressing ? listed exactly one key — its own close — and every real
  // binding became undiscoverable (H1).
  const helpContext = getActiveContext({ ...uiState, showHelp: false });
  const helpBindings = showHelp
    ? [
        ...getBindings(helpContext, uiState),
        {
          id: 'help.close',
          keys: ['escape', '?'],
          label: 'Esc',
          help: 'Close this help panel',
          priority: 90,
        },
      ]
    : [];

  // Apply one of the project actions (start/stop/restart) to the selected
  // project's actionable containers, or to the selected service container.
  // One batch at a time; failures never stop the remaining attempts.
  const runProjectBatch = React.useCallback(
    async (actionKey) => {
      if (projectBatchRef.current || composeRunner.status !== 'idle') return;
      const meta = {
        start: {
          label: 'Starting',
          doneLabel: 'Started',
          verb: 'start',
          runner: (id) => actions.startContainer(id),
        },
        stop: {
          label: 'Stopping',
          doneLabel: 'Stopped',
          verb: 'stop',
          runner: (id) => actions.stopContainer(id),
        },
        restart: {
          label: 'Restarting',
          doneLabel: 'Restarted',
          verb: 'restart',
          runner: (id) => actions.restartContainer(id),
        },
      }[actionKey];
      if (!meta) return;

      const row = selectedProjectRow;
      let candidates = [];
      if (row?.kind === 'project') {
        candidates = row.project?.containers ?? [];
      } else if (row?.kind === 'service' && row.container) {
        candidates = [row.container];
      }
      // Both progress and failures speak in Compose service names, not the
      // longer container names. The id survives so the runner still targets
      // the right container.
      const actionable = filterActionable(candidates, actionKey).map(
        (candidate) => ({
          ...candidate,
          name: serviceNameOf(candidate),
        })
      );
      if (actionable.length === 0) {
        actions.setTimedMessage(
          STRINGS.projects.batch.nothing(meta.verb),
          'yellow'
        );
        return;
      }

      projectBatchRef.current = true;
      try {
        const result = await applyToContainers(actionable, meta.runner, {
          onProgress: (done, total, current) => {
            actions.setTimedMessage(
              STRINGS.projects.batch.progress(
                meta.label,
                done + 1,
                total,
                sanitizeTerminalText(current) || STRINGS.projects.unknownService
              ),
              'yellow',
              60000
            );
          },
        });
        const ok = result.ok.length;
        if (result.failed.length > 0) {
          const failures = result.failed.map((failure) => ({
            name:
              sanitizeTerminalText(failure.name) ||
              STRINGS.projects.unknownService,
            reason: shortReason(failure.error),
          }));
          actions.setTimedMessage(
            STRINGS.projects.batch.completedWithFailures(
              meta.doneLabel,
              ok,
              actionable.length,
              STRINGS.projects.batch.failureList(failures)
            ),
            'red',
            6000
          );
        } else {
          actions.setTimedMessage(
            STRINGS.projects.batch.completed(
              meta.doneLabel,
              ok,
              actionable.length
            ),
            'green'
          );
        }
      } finally {
        projectBatchRef.current = false;
      }
    },
    [actions, selectedProjectRow, composeRunner.status]
  );

  const requestComposeAction = React.useCallback(
    (action) => {
      if (!selectedProject || !projectComposeReady) return;
      if (projectBatchRef.current) return;
      composeRunner.request(action, selectedProject);
    },
    [selectedProject, projectComposeReady, composeRunner]
  );

  // Action handlers for the keymap
  const handlers = React.useMemo(
    () => ({
      // List context
      'container.start': () => {
        if (router.view === 'projects') {
          runProjectBatch('start');
          return;
        }
        const container = selection.selectedContainer;
        if (!container) return;
        actions.handleAction({
          actionFn: async (id) => await actions.startContainer(id),
          actionLabel: 'Starting',
          actionVerb: 'start',
          container: selection.selectedContainer,
          stateCheck: (c) =>
            (c.state === 'running' || c.status === 'running') &&
            'Container is already running.',
        });
      },
      'container.stop': () => {
        if (router.view === 'projects') {
          runProjectBatch('stop');
          return;
        }
        const container = selection.selectedContainer;
        if (!container) return;
        actions.handleAction({
          actionFn: async (id) => await actions.stopContainer(id),
          actionLabel: 'Stopping',
          actionVerb: 'stop',
          container: selection.selectedContainer,
          // D24: a container that was created and never ran is already
          // stopped, and Docker answers `stop` on it with a raw engine error.
          // Only `state` carries that: the list mapper copies Docker's
          // `State: 'created'` (lower-case) into `state` while `status` gets
          // the display string `Created`, so the `status` alternatives below
          // are tolerance for shapes that only carry `status` and cannot
          // match this one.
          stateCheck: (c) =>
            (c.state === 'exited' ||
              c.status === 'exited' ||
              c.state === 'stopped' ||
              c.status === 'stopped' ||
              c.state === 'created') &&
            'Container is already stopped.',
        });
      },
      'container.restart': () => {
        if (router.view === 'projects') {
          runProjectBatch('restart');
          return;
        }
        const container = selection.selectedContainer;
        if (!container) return;
        actions.handleAction({
          actionFn: async (id) => await actions.restartContainer(id),
          actionLabel: 'Restarting',
          actionVerb: 'restart',
          container: selection.selectedContainer,
        });
      },
      'project.compose.up': () => requestComposeAction('up'),
      'project.compose.down': () => requestComposeAction('down'),
      'project.compose.restart': () => requestComposeAction('restart'),
      'project.compose.rebuild': () => requestComposeAction('rebuild'),
      'process.confirm': () => {
        if (composeRunner.status === 'confirming') composeRunner.confirm();
      },
      'process.cancel': () => {
        if (composeRunner.status === 'confirming') composeRunner.cancel();
      },
      'process.interrupt': () => {
        if (composeRunner.status === 'running') composeRunner.cancel();
      },
      'process.dismiss': () => {
        if (
          composeRunner.status === 'done' ||
          composeRunner.status === 'failed' ||
          composeRunner.status === 'cancelled'
        ) {
          composeRunner.dismiss();
        }
      },
      'container.logs': () => {
        if (router.view === 'projects') {
          const container =
            selectedProjectRow?.kind === 'service'
              ? selectedProjectRow.container
              : null;
          if (!container) return;
          const { tail, reachedStart } = initialLogRequest(container.state);
          logsViewer.openLogs({
            reachedStart,
            containerId: container.id,
            container,
          });
          startLogsStream(container.id, tail);
          return;
        }
        const container = selection.selectedContainer;
        if (!container) return;
        const { tail, reachedStart } = initialLogRequest(container.state);
        logsViewer.openLogs({
          reachedStart,
          containerId: container.id,
          container,
        });
        startLogsStream(container.id, tail);
      },
      'project.toggle': () => {
        if (
          selectedProjectRow?.kind === 'project' &&
          selectedProjectRow.project
        ) {
          projectState.toggle(selectedProjectRow.project.name);
        }
      },
      'container.shell': () => {
        const container = selection.selectedContainer;
        if (!container) return;
        shellMode.openShell(container);
      },
      'container.erase': () => {
        const container = selection.selectedContainer;
        if (!container) return;
        eraseConfirmation.startErase();
        actions.setMessage(
          'Are you sure you want to erase this container? (y/n)'
        );
        actions.setMessageColor('yellow');
      },
      // TASK-8: recreate the failed container with the diagnosis applied.
      // The fix is never applied directly — the wizard opens on the review
      // step with the touched rows marked, so the user confirms the diff.
      'container.fix': async () => {
        // Two F presses in quick succession would interleave two reads of the
        // same container and open the wizard twice.
        if (fixInFlightRef.current) return;
        const container = selection.selectedContainer;
        const fix = diagnostics.diagnosis?.fix;
        if (!container || !fix) return;
        fixInFlightRef.current = true;

        // One try around the whole body: a throw anywhere between arming the
        // lock and releasing it would otherwise leave F dead for the rest of
        // the session, with nothing on screen to explain why. An explanation
        // feature that silently disables its own key is worse than one that
        // says it failed.
        try {
          actions.setTimedMessage(
            `Reading ${container.name}'s configuration...`,
            'cyan'
          );

          const details = await getContainerDetails(container.id).catch(
            () => null
          );
          if (!details) {
            // Refusing here, because carrying on means building a container
            // with no environment at all: a postgres without
            // POSTGRES_PASSWORD would die the same way it just did, and the
            // review would say "Env (none)" as if that were the plan. The
            // wizard is one key away and it never pretends to know what the
            // user needs.
            actions.setTimedMessage(
              `Couldn't read ${container.name}'s configuration — press C to create one from scratch`,
              'red'
            );
            return;
          }

          // The image's own env is what tells us which variables are the
          // user's. getImageEnv answers null rather than throwing, but a
          // rejection here would still strand the lock without this catch.
          const imageEnv = await getImageEnv(container.image);

          const base = containerToCreationValues(
            container,
            { env: details.env, cmd: details.cmd },
            imageEnv
          );
          const takenNames = new Set(containers.map((c) => c.name));
          const usedHostPorts = new Set(containers.flatMap(hostPortsOf));
          const { values, changedFields } = applyFix(base, fix, {
            takenNames,
            usedHostPorts,
          });

          supersededRef.current = { id: container.id, name: container.name };
          backHintShownRef.current = false;
          setCreatingContainer(true);
          await creation.prefillCreation(values, changedFields);
        } catch (err) {
          actions.setTimedMessage(
            withContext(
              `Couldn't prepare the fix for ${container.name}`,
              err.message
            ),
            'red'
          );
        } finally {
          fixInFlightRef.current = false;
        }
      },
      'container.create': () => {
        supersededRef.current = null;
        backHintShownRef.current = false;
        creation.resetCreation();
        setCreatingContainer(true);
      },
      'cleanup.delete': async () => {
        const target = pendingCleanup;
        setPendingCleanup(null);
        if (!target) return;
        actions.setTimedMessage('Removing the failed container...', 'yellow');
        try {
          await actions.removeContainer(target.id);
          actions.setTimedMessage(
            `Removed ${target.name}, the container that failed.${startHint(target.replacement)}`,
            'green'
          );
        } catch (err) {
          actions.setTimedMessage(
            withContext(`Could not remove ${target.name}`, err.message),
            'red'
          );
        }
      },
      'cleanup.keep': () => {
        setPendingCleanup(null);
        actions.setTimedMessage(
          `${pendingCleanup?.name ?? 'The failed container'} kept.${startHint(pendingCleanup?.replacement)}`,
          'gray'
        );
      },
      'nav.up': () =>
        router.view === 'projects'
          ? projectSelection.move(-1)
          : selection.move(-1),
      'nav.down': () =>
        router.view === 'projects'
          ? projectSelection.move(1)
          : selection.move(1),
      'debug.toggle': () => debugLogs.setShowDebugLogs((prev) => !prev),
      'app.search': () => view.openFilter(),
      'sort.cycle': () => view.cycleSort(),
      // Filter context: Enter closes keeping the query, Esc clears and closes.
      'filter.apply': () => view.closeFilter(),
      'filter.clear': () => view.clearFilter(),
      'app.quit': () => {
        quitConfirmation.start();
        actions.setMessage('Are you sure you want to quit? [y] Yes  [n] No');
        actions.setMessageColor('yellow');
      },
      'app.help': () => setShowHelp((prev) => !prev),
      'view.next': () => router.nextView(),
      'view.prev': () => router.prevView(),
      'view.goto': (digit) => {
        const target = router.views[Number(digit) - 1];
        if (target) router.setView(target.id);
      },

      // Wizard context
      'wizard.next': () => {
        if (creation.step === 0 && creation.selectedSuggestionIndex >= 0) {
          creation.applyFocusedSuggestion();
        } else {
          creation.nextStep();
        }
      },
      'wizard.tab': () => {
        if (creation.step === 0) {
          // Trigger Hub search if not already searching and image name is not empty
          if (!isSearchingHub && (creation.imageName || '').trim() !== '') {
            triggerHubSearch();
          }
        } else if (creation.step === 3) {
          // Insert next suggested env var
          insertNextSuggestedEnv?.();
        }
      },
      'wizard.list_up': () => creation.moveSuggestionSelection(-1),
      'wizard.list_down': () => creation.moveSuggestionSelection(1),
      'wizard.back': () => {
        // Esc chain: suggestions → Hub search → prev step → discard confirm → exit
        if (creation.isSearchingHub) {
          creation.cancelHubSearch();
          return;
        }
        if (hasOpenList(creation)) {
          creation.closeSuggestions();
          return;
        }
        if (creation.step > 0) {
          creation.prevStep();
          showBackHintOnce();
          return;
        }
        if (!creation.hasAnyInput()) {
          creation.cancelCreation();
          setCreatingContainer(false);
          return;
        }
        discardConfirmation.start();
        creation.setMessage('');
      },

      // Wizard-list context
      'list.select': () => creation.applyFocusedSuggestion(),
      'list.up': () => creation.moveSuggestionSelection(-1),
      'list.down': () => creation.moveSuggestionSelection(1),

      // Wizard-review context
      'wizard-review.create': () => creation.nextStep(),
      'wizard-review.edit-1': () => creation.editFromReview(0),
      'wizard-review.edit-2': () => creation.editFromReview(1),
      'wizard-review.edit-3': () => creation.editFromReview(2),
      'wizard-review.edit-4': () => creation.editFromReview(3),
      'wizard-review.row-up': () => creation.moveReviewRow(-1),
      'wizard-review.row-down': () => creation.moveReviewRow(1),
      'wizard-review.back': () => creation.prevStep(),

      // Secrets context
      'secrets.generate': () => creation.generateSecretForField(),
      'secrets.reveal': () => creation.toggleRevealSecrets(),

      // Logs context
      'logs.close': () => logsViewer.closeLogs(),
      'logs.up': () => logsViewer.scrollLogs(1),
      'logs.down': () => logsViewer.scrollLogs(-1),
      'logs.pageup': () =>
        logsViewer.scrollLogs(logsViewer.viewHeightRef.current - 1),
      'logs.pagedown': () =>
        logsViewer.scrollLogs(-(logsViewer.viewHeightRef.current - 1)),
      'logs.follow': () => logsViewer.toggleFollow(),
      'logs.top': () => logsViewer.scrollToTop(),
      'logs.bottom': () => logsViewer.scrollToBottom(),
      'logs.earlier': () => logsViewer.loadEarlier(getLogsChunk),
      'logs.search': () => logsViewer.openSearch(),
      'logs.next': () => logsViewer.jumpToMatch(1),
      'logs.prev': () => logsViewer.jumpToMatch(-1),
      'logs.filter': () => logsViewer.toggleFilter(),
      'logs-search.apply': () => logsViewer.closeSearch(),
      'logs-search.clear': () => logsViewer.clearSearch(),

      // Confirm context
      'confirm.yes': () => eraseConfirmation.processEraseConfirmation('y', {}),
      'confirm.no': () => eraseConfirmation.processEraseConfirmation('n', {}),

      // Wizard-discard context
      'confirm-discard.yes': () => discardConfirmation.processKey('y', {}),
      'confirm-discard.no': () => discardConfirmation.processKey('n', {}),

      // Confirm-quit context
      'confirm-quit.yes': () => quitConfirmation.processKey('y'),
      'confirm-quit.no': () => quitConfirmation.processKey('n'),

      // Update context. A failed attempt goes back to the banner first, so U
      // stays the one key that retries. Without a self-update command (npx or
      // a source checkout) nothing runs: the exact command is shown instead.
      'app.update': () => {
        if (updater.status === 'failed') updater.acknowledge();
        if (!updater.canSelfUpdate) {
          actions.setMessage(manualUpdateText(updater));
          actions.setMessageColor('yellow');
          return;
        }
        updater.openConfirm();
      },
      'confirm-update.yes': () => updater.confirm(),
      'confirm-update.no': () => {
        updater.cancel();
        actions.setMessage('');
        actions.setMessageColor('');
      },

      // Help context
      'help.close': () => setShowHelp(false),

      // Debug context
      'debug.close': () => debugLogs.setShowDebugLogs(false),

      // Disconnected context
      'connection.retry': () => connection?.retry?.(),
      // Connection screen has no visible message bar — quit directly
      // instead of opening an invisible confirmation.
      'connection.quit': () => exitHandler.handleExitCommand('q'),
      'connection.launch': () => launcher.start(),
      'connection.launch-confirm': () => launcher.confirm(),
      'connection.launch-cancel': () => launcher.reset(),
      'connection.launch-wait-cancel': () => launcher.cancelWait(),
      'connection.launch-keep-waiting': () => launcher.keepWaiting(),
      'connection.launch-timeout-cancel': () => {
        launcher.cancelWait();
        launcher.reset();
      },
      'connection.launch-failed-ack': () => launcher.reset(),
    }),
    [
      containers,
      view,
      selection.selectedContainer,
      selection.move,
      router.view,
      projectSelection.move,
      selectedProjectRow,
      projectState.toggle,
      runProjectBatch,
      requestComposeAction,
      composeRunner,
      actions,
      logsViewer,
      startLogsStream,
      shellMode,
      eraseConfirmation,
      discardConfirmation,
      quitConfirmation,
      creation,
      debugLogs,
      exitHandler,
      connection,
      launcher,
      diagnostics,
      pendingCleanup,
      updater,
      triggerHubSearch,
      isSearchingHub,
      insertNextSuggestedEnv,
      showBackHintOnce,
      router.nextView,
      router.prevView,
      router.setView,
      router.views,
    ]
  );

  // The message line follows the update flow. Keyed on status alone on
  // purpose: `updater` is not guaranteed to keep its identity between renders
  // (nor `actions`, see dispatch), and the text only changes when the flow
  // moves between states. The latest updater is read through a ref.
  const updaterRef = React.useRef(updater);
  updaterRef.current = updater;
  const updaterStatus = updater.status;
  const { setMessage: setActionsMessage, setMessageColor: setActionsColor } =
    actions;
  React.useEffect(() => {
    const text = updateMessageFor({
      ...updaterRef.current,
      status: updaterStatus,
    });
    if (!text) return;
    setActionsMessage(text());
    setActionsColor(updateColorFor(updaterStatus));
  }, [updaterStatus, setActionsMessage, setActionsColor]);

  /**
   * The one way a binding takes effect.
   *
   * The cleanup question only stays armed while it is on screen: any other key
   * overwrites the message, and an invisible `y` that deletes a container is
   * what principle 1 rules out. Living here rather than in useInput means the
   * rule cannot be bypassed by reaching a handler another way.
   *
   * @param {string} bindingId
   * @param {string} [input] - The typed character, for bindings that read it
   *   (view.goto takes the digit pressed).
   */
  const dispatch = React.useCallback(
    (bindingId, input) => {
      if (pendingCleanup && !bindingId.startsWith('cleanup.')) {
        setPendingCleanup(null);
        // The question is gone; leaving its text behind would invite the very
        // y it no longer answers.
        if (actions.message.includes('[y] Yes')) {
          actions.setMessage('');
        }
      }
      const handler = handlers[bindingId];
      if (handler) handler(input);
    },
    // `actions` is a fresh object every render (useContainerActions returns a
    // new literal), so this callback is recreated too. That is harmless — the
    // message read happens at dispatch time — but it is why no stable-identity
    // claim can be made about any dependency here.
    [pendingCleanup, handlers, actions]
  );

  // Single keyboard entry point — declarative keymap dispatch
  useInput((input, key) => {
    // Ctrl+C never exits while a Compose command is waiting for confirmation
    // or running: it cancels that process. Outside a Compose panel it keeps
    // the usual quit path.
    if (key.ctrl && (input === 'c' || input === 'C')) {
      if (
        composeRunner.status === 'confirming' ||
        composeRunner.status === 'running'
      ) {
        composeRunner.cancel();
      } else {
        exitHandler.handleExitCommand('q');
      }
      return;
    }

    const ctx = getActiveContext(uiState);

    // Ink v6 maps \x7f (Backspace on most terminals) to key.delete instead
    // of key.backspace. Normalize so text editing always receives backspace.
    const normalizedKey =
      key.delete && !key.backspace
        ? { ...key, delete: false, backspace: true }
        : key;

    // Text fields have priority in wizard contexts
    const WIZARD_CONTEXTS = ['wizard', 'wizard-list'];
    if (
      WIZARD_CONTEXTS.includes(ctx) &&
      creation.handleFieldKey(input, normalizedKey)
    ) {
      return;
    }

    // The filter field has the same priority: almost every character is text
    // and is resolved before the keymap. Enter and Esc come back false and
    // fall through to resolveKey, which maps them to filter.apply/filter.clear.
    if (ctx === 'filter' && view.handleFilterKey(input, normalizedKey)) {
      return;
    }

    // The log search field, same priority as the list filter above.
    if (
      ctx === 'logs-search' &&
      logsViewer.handleSearchKey(input, normalizedKey)
    ) {
      return;
    }

    const binding = resolveKey(ctx, input, key, uiState);
    if (binding) {
      dispatch(binding.id, input);
    }
  });

  return {
    selected: selection.selected,
    selectedContainer,
    logsContainer: logsViewer.container,
    setSelected: selection.setSelected,
    // Ordered list, its unfiltered size and the active mode — one object the
    // App reads instead of re-deriving the order on its own.
    view,
    message: creatingContainer ? creation.message : actions.message,
    messageColor: creatingContainer
      ? creation.messageColor
      : actions.messageColor,
    showLogs: logsViewer.showLogs,
    logs: logsViewer.shownLogs,
    logsHead: logsViewer.headNotice,
    logsHighVolume: logsViewer.highVolume,
    logsScrollOffset: logsViewer.scrollOffset,
    logsFollowing: logsViewer.following,
    logsPending: logsViewer.pendingCount,
    logsSearch: logsViewer.search,
    setLogsViewHeight: logsViewer.setViewHeight,
    exitLogs: logsViewer.closeLogs,
    creatingContainer,
    startCreation: () => {
      supersededRef.current = null;
      backHintShownRef.current = false;
      creation.resetCreation();
      setCreatingContainer(true);
    },
    // One diagnosis, shared with the panel: the log is read once.
    diagnosis: diagnostics.diagnosis,
    isDiagnosing: diagnostics.isLoading,
    pendingCleanup,
    creationStep: creation.step,
    imageNameInput: creation.imageName,
    containerNameInput: creation.containerName,
    portInput: creation.portInput,
    envInput: creation.envInput,
    creation,
    actions,
    logsViewer,
    confirmErase: eraseConfirmation.confirmErase,
    confirmDiscard: discardConfirmation.active,
    confirmQuit: quitConfirmation.active,
    showDebugLogs: debugLogs.showDebugLogs,
    debugLogs: debugLogs.debugLogs,
    showHelp,
    context,
    keymapBindings,
    // The top-level view (containers, projects, images). `view` above is the
    // list ordering, so the router's value is exposed under its own names.
    activeView: router.view,
    views: router.views,
    setActiveView: router.setView,
    projects: projectState,
    selectedProjectRow,
    composeRunner,
    compose: composeRunner,
    composeAvailability,
    composeUnavailable,
    projectComposeReady,
    projectFileUnavailable,
    projectsNoticeLines,
    // Title source for the help panel: the context underneath it.
    helpContext,
    helpBindings,
    // Exposed so the keymap can be exercised end to end in tests without
    // simulating a terminal.
    handlers,
    dispatch,
  };
}
