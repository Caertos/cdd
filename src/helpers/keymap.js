/**
 * Central keymap module — single source of truth for all keybindings.
 * The HUD and help panel derive from this data, so they can never contradict it.
 *
 * @module keymap
 */

import { STRINGS } from './strings.js';

/**
 * Context identifiers. In each instant CDD is in exactly one context.
 * @typedef {'list'|'projects'|'images'|'filter'|'wizard'|'wizard-list'|'wizard-discard'|'wizard-review'|'logs'|'logs-search'|'confirm'|'help'|'debug'|'confirm-quit'|'confirm-update'|'disconnected'} ContextId
 */

/**
 * @typedef {Object} Binding
 * @property {string} id            - Stable identifier, e.g. 'container.start'
 * @property {string[]} keys        - Keys that trigger it, e.g. ['i']
 * @property {string} label         - Short label for the HUD, e.g. 'Start'
 * @property {string} [help]        - Long description for the help panel
 * @property {number} [priority=50] - HUD order; higher = further left
 * @property {(state: any) => boolean} [when] - If false, key is inactive
 */

/** @type {Binding} Shared by every view, so it is one object referenced from each context. */
const APP_QUIT_BINDING = {
  id: 'app.quit',
  keys: ['q'],
  label: 'Exit',
  help: 'Quit CDD',
  priority: 60,
};

/** @type {Binding} */
const APP_HELP_BINDING = {
  id: 'app.help',
  keys: ['?'],
  label: 'Help',
  help: 'Show this help',
  priority: 5,
};

/** @type {Binding} Low priority so the global view keys do not push existing HUD entries. */
const VIEW_NEXT_BINDING = {
  id: 'view.next',
  keys: ['tab'],
  label: 'Next view',
  help: 'Switch to the next view',
  priority: 3,
};

/** @type {Binding} */
const VIEW_PREV_BINDING = {
  id: 'view.prev',
  keys: ['shift+tab'],
  label: 'Prev view',
  help: 'Switch to the previous view',
  priority: 3,
};

/** @type {Binding} */
const VIEW_GOTO_BINDING = {
  id: 'view.goto',
  keys: ['1', '2', '3'],
  label: 'View',
  help: 'Jump to a view (1 Containers, 2 Projects, 3 Images)',
  priority: 3,
};

/** @type {Record<ContextId, Binding[]>} */
export const KEYMAP = {
  list: [
    {
      id: 'container.start',
      keys: ['i'],
      label: 'Start',
      help: 'Start the selected container',
      priority: 90,
      when: (s) => s.hasSelection,
    },
    {
      id: 'container.stop',
      keys: ['p'],
      label: 'Stop',
      help: 'Stop the selected container',
      priority: 85,
      // D24: there is nothing to stop on a container that is not running, so
      // the key stays off the HUD and the help panel instead of waiting to be
      // pressed. `canStop` is computed by useControls; an unknown value keeps
      // the key, because a key that vanishes wrongly is worse than one that is
      // briefly a no-op — the handler's stateCheck still refuses the call and
      // says why.
      when: (s) => s.hasSelection && s.canStop !== false,
    },
    {
      id: 'container.restart',
      keys: ['r'],
      label: 'Restart',
      help: 'Restart the selected container',
      priority: 80,
      when: (s) => s.hasSelection,
    },
    {
      id: 'container.logs',
      keys: ['l'],
      label: 'Logs',
      help: 'Open the logs viewer',
      priority: 45,
      when: (s) => s.hasSelection,
    },
    {
      id: 'container.shell',
      keys: ['s'],
      label: 'Shell',
      help: 'Open an interactive shell',
      priority: 65,
      when: (s) => s.hasSelection,
    },
    {
      id: 'container.erase',
      keys: ['e'],
      label: 'Erase',
      help: 'Remove the selected container',
      priority: 60,
      when: (s) => s.hasSelection,
    },
    {
      id: 'container.fix',
      // keyNameOf() turns shift+f into 'shift+F', not 'F', so both spellings
      // are listed. Lowercase 'f' stays unbound on purpose: it sits too close
      // to 'F' to be safe, and TASK-9 puts the filter on '/'.
      keys: ['F', 'shift+F'],
      label: 'Fix',
      help: 'Recreate the container with the diagnosis applied',
      priority: 75,
      when: (s) => s.hasSelection && s.canFix,
    },
    {
      id: 'container.create',
      keys: ['c'],
      label: 'Create',
      help: 'Open the container creation wizard',
      priority: 50,
    },
    {
      id: 'nav.up',
      keys: ['up'],
      label: 'Previous',
      help: 'Move selection up',
      priority: 40,
    },
    {
      id: 'nav.down',
      keys: ['down'],
      label: 'Next',
      help: 'Move selection down',
      priority: 40,
    },
    {
      id: 'debug.toggle',
      keys: ['d'],
      label: 'Debug',
      help: 'Toggle debug log panel',
      priority: 30,
    },
    {
      id: 'app.search',
      keys: ['/'],
      label: 'Search',
      help: 'Search containers by name, image or state',
      priority: 70,
    },
    {
      id: 'sort.cycle',
      // keyNameOf() turns shift+o into 'shift+O', not 'O', so both spellings
      // are listed — the same reason F is declared twice. The plain lowercase
      // 'o' is listed too: sort is harmless and nobody should have to guess
      // that they need Shift, which is exactly the confusion F's guard avoids
      // for the (destructive) fix.
      keys: ['o', 'O', 'shift+O'],
      label: 'Sort',
      help: 'Cycle the sort order',
      priority: 24,
    },
    APP_QUIT_BINDING,
    APP_HELP_BINDING,
    {
      // Asked once, right after the replacement exists. The failed container
      // may hold something nobody has looked at yet, so it is never deleted
      // without an answer (principle 1).
      id: 'cleanup.delete',
      keys: ['y'],
      label: 'Yes',
      help: 'Delete the container that failed',
      priority: 95,
      when: (s) => s.confirmCleanup,
    },
    {
      id: 'cleanup.keep',
      keys: ['n'],
      label: 'No',
      help: 'Keep the container that failed',
      priority: 94,
      when: (s) => s.confirmCleanup,
    },
    {
      id: 'app.update',
      // keyNameOf() reports Shift+U as 'shift+U' and a plain capital as 'U',
      // so all three spellings are listed — the same reason F is declared
      // twice on container.fix. Lowercase 'u' is unbound elsewhere in list.
      keys: ['u', 'U', 'shift+U'],
      label: 'Update',
      help: 'Update CDD to the newest version on npm',
      priority: 15,
      when: (s) =>
        s.updateStatus === 'available' || s.updateStatus === 'failed',
    },
    VIEW_NEXT_BINDING,
    VIEW_PREV_BINDING,
    VIEW_GOTO_BINDING,
  ],
  // The projects view: project-level actions in HUD-priority order. The
  // containers view keeps its own list context; keys here resolve only when
  // the project selection supports them.
  projects: [
    {
      id: 'container.start',
      keys: ['i'],
      label: STRINGS.projects.bindings.start.label,
      help: STRINGS.projects.bindings.start.help,
      priority: 90,
      when: (s) => Boolean(s.projectHasSelection),
    },
    {
      id: 'container.stop',
      keys: ['p'],
      label: STRINGS.projects.bindings.stop.label,
      help: STRINGS.projects.bindings.stop.help,
      priority: 85,
      when: (s) => Boolean(s.projectHasSelection),
    },
    {
      id: 'container.restart',
      keys: ['r', 'R', 'shift+R'],
      label: STRINGS.projects.bindings.restart.label,
      help: STRINGS.projects.bindings.restart.help,
      priority: 80,
      when: (s) =>
        Boolean(s.projectHasSelection) && s.projectComposeReady !== true,
    },
    {
      id: 'project.compose.up',
      keys: ['u', 'U', 'shift+U'],
      label: STRINGS.projects.bindings.up.label,
      help: STRINGS.projects.bindings.up.help,
      priority: 88,
      when: (s) => s.projectComposeReady === true,
    },
    {
      id: 'project.compose.down',
      keys: ['d', 'D', 'shift+D'],
      label: STRINGS.projects.bindings.down.label,
      help: STRINGS.projects.bindings.down.help,
      priority: 84,
      when: (s) => s.projectComposeReady === true,
    },
    {
      id: 'project.compose.restart',
      keys: ['r', 'R', 'shift+R'],
      label: STRINGS.projects.bindings.composeRestart.label,
      help: STRINGS.projects.bindings.composeRestart.help,
      priority: 80,
      when: (s) => s.projectComposeReady === true,
    },
    {
      id: 'project.compose.rebuild',
      keys: ['b', 'B', 'shift+B'],
      label: STRINGS.projects.bindings.rebuild.label,
      help: STRINGS.projects.bindings.rebuild.help,
      priority: 82,
      when: (s) => s.projectComposeReady === true,
    },
    {
      id: 'project.toggle',
      keys: ['enter', 'right'],
      label: STRINGS.projects.bindings.toggle.label,
      help: STRINGS.projects.bindings.toggle.help,
      priority: 70,
      when: (s) => Boolean(s.projectHasProject),
    },
    {
      id: 'container.logs',
      keys: ['l'],
      label: STRINGS.projects.bindings.logs.label,
      help: STRINGS.projects.bindings.logs.help,
      priority: 45,
      when: (s) => Boolean(s.projectHasService),
    },
    {
      id: 'nav.up',
      keys: ['up'],
      label: 'Previous',
      help: 'Move selection up',
      priority: 40,
    },
    {
      id: 'nav.down',
      keys: ['down'],
      label: 'Next',
      help: 'Move selection down',
      priority: 40,
    },
    VIEW_NEXT_BINDING,
    VIEW_PREV_BINDING,
    VIEW_GOTO_BINDING,
    APP_QUIT_BINDING,
    APP_HELP_BINDING,
  ],
  // The images view has no list keys yet: only the global view-switching,
  // quit and help bindings apply there.
  images: [
    VIEW_NEXT_BINDING,
    VIEW_PREV_BINDING,
    VIEW_GOTO_BINDING,
    APP_QUIT_BINDING,
    APP_HELP_BINDING,
  ],
  // The filter field. Almost every character is text and is resolved before
  // the keymap (see useControls' handleFilterKey), so only the two control keys
  // — and Help — live here. Enter keeps the query, Esc clears it (§3.1, §5.6).
  filter: [
    {
      id: 'filter.apply',
      keys: ['enter'],
      label: 'Apply',
      help: 'Close the filter and keep it',
      priority: 90,
    },
    {
      id: 'filter.clear',
      keys: ['escape'],
      label: 'Clear',
      help: 'Close the filter and clear it',
      priority: 80,
    },
    {
      id: 'app.help',
      keys: ['?'],
      label: 'Help',
      help: 'Show this help',
      priority: 5,
    },
  ],
  wizard: [
    {
      id: 'wizard.next',
      keys: ['enter'],
      label: 'Continue',
      help: 'Confirm and continue to next step',
      priority: 90,
    },
    {
      id: 'wizard.tab',
      keys: ['tab', 'shift+tab'],
      label: 'Suggest',
      help: 'Search Hub or insert env var',
      priority: 85,
      when: (s) => s.wizardStep === 0 || s.wizardStep === 3,
    },
    {
      id: 'wizard.list_up',
      keys: ['up'],
      label: 'Previous',
      help: 'Navigate suggestions up',
      priority: 80,
      when: (s) => s.wizardStep === 0 && s.hasActiveList,
    },
    {
      id: 'wizard.list_down',
      keys: ['down'],
      label: 'Next',
      help: 'Navigate suggestions down',
      priority: 80,
      when: (s) => s.wizardStep === 0 && s.hasActiveList,
    },
    {
      id: 'wizard.back',
      keys: ['escape'],
      label: 'Back',
      help: 'Go back one step (or cancel from first step)',
      priority: 70,
    },
    {
      id: 'secrets.generate',
      keys: ['ctrl+g'],
      label: '^G',
      help: 'Generate a strong password for secret field',
      priority: 65,
      when: (s) => s.wizardStep === 3 && s.isSecretField,
    },
    {
      id: 'secrets.reveal',
      keys: ['ctrl+r'],
      label: '^R',
      help: 'Toggle reveal/hide secret values',
      priority: 65,
      when: (s) => s.wizardStep === 3 && s.hasSecrets,
    },
    {
      id: 'app.help',
      keys: ['?'],
      label: 'Help',
      help: 'Show this help',
      priority: 5,
    },
  ],
  'wizard-list': [
    {
      id: 'list.select',
      keys: ['enter'],
      label: 'Select',
      help: 'Select the focused item',
      priority: 90,
    },
    {
      id: 'list.up',
      keys: ['up'],
      label: 'Previous',
      help: 'Move focus up',
      priority: 80,
    },
    {
      id: 'list.down',
      keys: ['down'],
      label: 'Next',
      help: 'Move focus down',
      priority: 80,
    },
    {
      id: 'wizard.back',
      keys: ['escape'],
      label: 'Back',
      help: 'Close the list',
      priority: 70,
    },
    {
      id: 'app.help',
      keys: ['?'],
      label: 'Help',
      help: 'Show this help',
      priority: 5,
    },
  ],
  'wizard-discard': [
    {
      id: 'confirm-discard.yes',
      keys: ['y', 'Y'],
      label: 'Discard',
      help: 'Discard and exit',
      priority: 90,
    },
    {
      id: 'confirm-discard.no',
      keys: ['n', 'N', 'escape'],
      label: 'Keep',
      help: 'Keep editing',
      priority: 80,
    },
  ],
  'wizard-review': [
    {
      id: 'wizard-review.create',
      keys: ['enter'],
      label: 'Create',
      help: 'Create the container',
      priority: 90,
    },
    {
      id: 'wizard-review.edit-1',
      keys: ['1'],
      label: 'Image',
      help: 'Edit image',
      priority: 80,
    },
    {
      id: 'wizard-review.edit-2',
      keys: ['2'],
      label: 'Name',
      help: 'Edit name',
      priority: 80,
    },
    {
      id: 'wizard-review.edit-3',
      keys: ['3'],
      label: 'Ports',
      help: 'Edit ports',
      priority: 80,
    },
    {
      id: 'wizard-review.edit-4',
      keys: ['4'],
      label: 'Env',
      help: 'Edit env vars',
      priority: 80,
    },
    {
      id: 'wizard-review.row-up',
      keys: ['up'],
      label: 'Previous',
      help: 'Navigate summary up',
      priority: 70,
    },
    {
      id: 'wizard-review.row-down',
      keys: ['down'],
      label: 'Next',
      help: 'Navigate summary down',
      priority: 70,
    },
    {
      id: 'wizard-review.back',
      keys: ['escape'],
      label: 'Back',
      help: 'Go back to env vars step',
      priority: 60,
    },
  ],
  logs: [
    {
      id: 'logs.up',
      keys: ['up'],
      label: 'Scroll up',
      help: 'Scroll up',
      priority: 90,
    },
    {
      id: 'logs.down',
      keys: ['down'],
      label: 'Scroll down',
      help: 'Scroll down',
      priority: 90,
    },
    {
      id: 'logs.pageup',
      keys: ['pageup'],
      label: 'Page up',
      help: 'Page up',
      priority: 80,
    },
    {
      id: 'logs.pagedown',
      keys: ['pagedown'],
      label: 'Page down',
      help: 'Page down',
      priority: 80,
    },
    {
      id: 'logs.top',
      keys: ['home'],
      label: 'Top',
      help: 'Go to the start of the log',
      priority: 78,
    },
    {
      id: 'logs.bottom',
      keys: ['end'],
      label: 'Latest',
      help: 'Go to the newest line and follow again',
      priority: 78,
    },
    {
      id: 'logs.earlier',
      keys: ['ctrl+u'],
      label: 'Earlier',
      help: 'Load earlier lines (when the start of the log is not loaded)',
      priority: 77,
      when: (s) => Boolean(s.logsCanLoadEarlier),
    },
    {
      id: 'logs.search',
      keys: ['/'],
      label: 'Search',
      help: 'Search the log (matches are highlighted)',
      priority: 76,
    },
    {
      id: 'logs.next',
      keys: ['n'],
      label: 'Next',
      help: 'Next match',
      priority: 74,
    },
    {
      id: 'logs.prev',
      // keyNameOf() reports Shift+N as 'shift+N', so both spellings are listed
      // (the same reason sort.cycle lists 'O' twice).
      keys: ['N', 'shift+N'],
      label: 'Prev',
      help: 'Previous match',
      priority: 74,
    },
    {
      id: 'logs.filter',
      keys: ['ctrl+f'],
      label: 'Filter',
      help: 'Show only the matching lines (toggle)',
      priority: 72,
    },
    {
      id: 'logs.follow',
      keys: ['f'],
      label: 'Follow',
      help: 'Toggle auto-follow',
      priority: 70,
    },
    {
      id: 'logs.close',
      keys: ['escape', 'q'],
      label: 'Close',
      help: 'Close the logs viewer',
      priority: 60,
    },
    {
      id: 'app.help',
      keys: ['?'],
      label: 'Help',
      help: 'Show this help',
      priority: 5,
    },
  ],
  // The log search field. Like the list filter, almost every character is text
  // and is resolved before the keymap; only the control keys live here.
  'logs-search': [
    {
      id: 'logs-search.apply',
      keys: ['enter'],
      label: 'Keep',
      help: 'Close the field and keep the search',
      priority: 90,
    },
    {
      id: 'logs-search.clear',
      keys: ['escape'],
      label: 'Clear',
      help: 'Close the field and clear the search',
      priority: 80,
    },
    {
      id: 'logs.filter',
      keys: ['ctrl+f'],
      label: 'Filter',
      help: 'Show only the matching lines (toggle)',
      priority: 70,
    },
    {
      id: 'app.help',
      keys: ['?'],
      label: 'Help',
      help: 'Show this help',
      priority: 5,
    },
  ],
  confirm: [
    {
      id: 'confirm.yes',
      keys: ['y'],
      label: 'Yes',
      help: 'Confirm the action',
      priority: 90,
    },
    {
      id: 'confirm.no',
      keys: ['n', 'escape'],
      label: 'No',
      help: 'Cancel the action',
      priority: 80,
    },
  ],
  // The process panel (Compose command output): it owns input while open.
  process: [
    {
      id: 'process.confirm',
      keys: ['enter'],
      label: STRINGS.projects.compose.keys.confirm.label,
      help: STRINGS.projects.compose.keys.confirm.help,
      priority: 90,
      when: (s) => s.composeStatus === 'confirming',
    },
    {
      id: 'process.cancel',
      keys: ['escape'],
      label: STRINGS.projects.compose.keys.cancel.label,
      help: STRINGS.projects.compose.keys.cancel.help,
      priority: 85,
      when: (s) => s.composeStatus === 'confirming',
    },
    {
      id: 'process.interrupt',
      keys: ['ctrl+c', 'escape'],
      label: STRINGS.projects.compose.keys.interrupt.label,
      help: STRINGS.projects.compose.keys.interrupt.help,
      priority: 90,
      when: (s) => s.composeStatus === 'running',
    },
    {
      id: 'process.dismiss',
      keys: ['enter', 'escape'],
      label: STRINGS.projects.compose.keys.dismiss.label,
      help: STRINGS.projects.compose.keys.dismiss.help,
      priority: 90,
      when: (s) =>
        s.composeStatus === 'done' ||
        s.composeStatus === 'failed' ||
        s.composeStatus === 'cancelled',
    },
  ],
  help: [
    {
      id: 'help.close',
      keys: ['escape', '?'],
      label: 'Close',
      help: 'Close this help panel',
      priority: 90,
    },
  ],
  debug: [
    {
      id: 'debug.close',
      keys: ['escape', 'd'],
      label: 'Close',
      help: 'Close debug panel',
      priority: 90,
    },
  ],
  'confirm-quit': [
    {
      id: 'confirm-quit.yes',
      keys: ['y', 'Y'],
      label: 'Quit',
      help: 'Quit CDD',
      priority: 90,
    },
    {
      id: 'confirm-quit.no',
      keys: ['n', 'N', 'escape'],
      label: 'Cancel',
      help: 'Cancel',
      priority: 80,
    },
  ],
  'confirm-update': [
    {
      id: 'confirm-update.yes',
      keys: ['y', 'Y', 'enter'],
      label: 'Update',
      help: 'Run the update now',
      priority: 90,
    },
    {
      id: 'confirm-update.no',
      keys: ['n', 'N', 'escape'],
      label: 'Cancel',
      help: 'Not now',
      priority: 80,
    },
  ],
  disconnected: [
    {
      id: 'connection.retry',
      keys: ['r'],
      label: 'Retry',
      help: 'Retry connection',
      priority: 90,
    },
    {
      id: 'connection.quit',
      keys: ['q'],
      label: 'Quit',
      help: 'Quit CDD',
      priority: 80,
    },
    {
      id: 'connection.launch',
      keys: ['s'],
      label: 'Launch',
      help: 'Start Docker for me',
      priority: 88,
      when: (s) => s.canLaunch && s.launchStatus === 'idle',
    },
    {
      id: 'connection.launch-confirm',
      keys: ['y', 'Y', 'enter'],
      label: 'Run',
      help: 'Confirm and run the command',
      priority: 95,
      when: (s) => s.launchStatus === 'confirming',
    },
    {
      id: 'connection.launch-cancel',
      keys: ['escape', 'n', 'N'],
      label: 'Cancel',
      help: 'Cancel',
      priority: 85,
      when: (s) => s.launchStatus === 'confirming',
    },
    {
      id: 'connection.launch-wait-cancel',
      keys: ['escape'],
      label: 'Stop',
      help: 'Stop waiting (Docker keeps starting)',
      priority: 95,
      when: (s) => s.launchStatus === 'waiting',
    },
    {
      id: 'connection.launch-keep-waiting',
      keys: ['enter', 'y', 'Y'],
      label: 'Wait',
      help: 'Keep waiting',
      priority: 95,
      when: (s) => s.launchStatus === 'timeout',
    },
    {
      id: 'connection.launch-timeout-cancel',
      keys: ['escape', 'n', 'N'],
      label: 'Give up',
      help: 'Give up waiting (Docker keeps starting)',
      priority: 85,
      when: (s) => s.launchStatus === 'timeout',
    },
    {
      id: 'connection.launch-failed-ack',
      keys: ['enter', 'escape'],
      label: 'Back',
      help: 'Back',
      priority: 90,
      when: (s) => s.launchStatus === 'failed',
    },
  ],
};

/**
 * Determines the active context from application state.
 * Pure function. Evaluation order matters: most specific wins.
 *
 * @param {Object} state
 * @param {boolean} [state.confirmErase]
 * @param {boolean} [state.confirmDiscard]
 * @param {boolean} [state.showHelp]
 * @param {boolean} [state.showLogs]
 * @param {boolean} [state.logSearchOpen] - The log search field is open
 * @param {boolean} [state.logsCanLoadEarlier] - The start of the log is not loaded, so Ctrl+U can load more
 * @param {boolean} [state.isFiltering] - The list filter field is open
 * @param {boolean} [state.creatingContainer]
 * @param {boolean} [state.hasActiveList]
 * @param {boolean} [state.showDebugLogs]
 * @param {boolean} [state.disconnected] - Docker unreachable with empty list
 * @param {boolean} [state.canLaunch] - A Docker launch method was detected
 * @param {string} [state.launchStatus] - Launcher state: 'idle'|'confirming'|'launching'|'waiting'|'ready'|'failed'|'timeout'
 * @param {boolean} [state.updateConfirming] - The "update CDD" yes/no is on screen
 * @param {string} [state.view] - The active view: 'containers' (default), 'projects' or 'images'
 * @param {string} [state.composeStatus] - Compose runner status: 'idle'|'confirming'|'running'|'done'|'failed'|'cancelled'
 * @returns {ContextId}
 */
export function getActiveContext(state) {
  if (state.composeStatus && state.composeStatus !== 'idle') return 'process';
  if (state.confirmErase) return 'confirm';
  if (state.showHelp) return 'help';
  if (state.showLogs) return state.logSearchOpen ? 'logs-search' : 'logs';
  if (state.isFiltering) return 'filter';
  if (state.creatingContainer) return getWizardContext(state);
  return getBaseContext(state);
}

/**
 * Context while the container-creation wizard is open.
 * @param {Object} state
 * @returns {ContextId}
 */
function getWizardContext(state) {
  if (state.confirmDiscard) return 'wizard-discard';
  if (state.wizardStep === 4) return 'wizard-review';
  if (state.hasActiveList) return 'wizard-list';
  return 'wizard';
}

/**
 * Context for the screens below the overlays and the wizard.
 * @param {Object} state
 * @returns {ContextId}
 */
function getBaseContext(state) {
  if (state.showDebugLogs) return 'debug';
  if (state.confirmQuit) return 'confirm-quit';
  if (state.updateConfirming) return 'confirm-update';
  if (state.disconnected) return 'disconnected';
  if (state.view === 'projects') return 'projects';
  if (state.view === 'images') return 'images';
  return 'list';
}

/**
 * Returns active bindings for a context, filtered by `when` and sorted by priority.
 *
 * @param {ContextId} context
 * @param {Object} state
 * @returns {Binding[]}
 */
export function getBindings(context, state) {
  const bindings = KEYMAP[context] ?? [];
  return bindings
    .filter((b) => !b.when || b.when(state))
    .sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50));
}

/**
 * Resolves a keypress against the context's bindings.
 *
 * @param {ContextId} context
 * @param {string} input
 * @import {Key} from 'ink'
 * @param {Key} key
 * @param {Object} state
 * @returns {Binding|null}
 */
export function resolveKey(context, input, key, state) {
  const name = keyNameOf(input, key);
  const bindings = getBindings(context, state);
  return bindings.find((b) => b.keys.includes(name)) ?? null;
}

/** Ink key flags mapped to key names, in precedence order. */
const KEY_FLAG_NAMES = [
  ['upArrow', 'up'],
  ['downArrow', 'down'],
  ['leftArrow', 'left'],
  ['rightArrow', 'right'],
  ['pageUp', 'pageup'],
  ['pageDown', 'pagedown'],
  ['home', 'home'],
  ['end', 'end'],
  ['tab', 'tab'],
  ['escape', 'escape'],
  ['return', 'enter'],
  ['delete', 'backspace'],
  ['backspace', 'backspace'],
];

/**
 * Normalizes Ink (input, key) to a stable key name.
 * @param {string} input
 * @import {Key} from 'ink'
 * @param {Key} key
 * @returns {string}
 */
export function keyNameOf(input, key) {
  if (key.tab && key.shift) return 'shift+tab';
  for (const [flag, name] of KEY_FLAG_NAMES) {
    if (key[flag]) return name;
  }
  if (input && key.ctrl) return `ctrl+${input.toLowerCase()}`;
  if (input && key.shift) return `shift+${input}`;
  if (input === '\r' || input === '\n') return 'enter';
  return input;
}
