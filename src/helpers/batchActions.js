/**
 * Pure helpers for applying a container action to a group of containers.
 * No I/O, no React, no state.
 */

const ACTIVE_STATES = new Set(['running', 'restarting', 'paused']);

/**
 * Normalizes a container's state from its `state` field, falling back to
 * Docker's human-readable `status` text when `state` is missing or empty.
 *
 * @param {unknown} container
 * @returns {string}
 */
function normalizeState(container) {
  if (container === null || typeof container !== 'object') return '';
  if (typeof container.state === 'string' && container.state.length > 0) {
    return container.state.toLowerCase();
  }
  if (typeof container.status !== 'string') return '';
  const status = container.status.toLowerCase();
  if (!status) return '';
  if (status === 'running' || status.startsWith('up ')) return 'running';
  if (status.startsWith('exited')) return 'exited';
  if (status === 'created') return 'created';
  if (status === 'paused') return 'paused';
  return status;
}

/**
 * Whether a container should receive the given action, based on its state.
 * Safe for null or non-object containers.
 *
 * @param {Object} container
 * @param {string} action
 * @returns {boolean}
 */
export function isActionable(container, action) {
  const state = normalizeState(container);
  if (action === 'start') return !ACTIVE_STATES.has(state);
  if (action === 'stop') return ACTIVE_STATES.has(state);
  if (action === 'restart') {
    return state === 'running' || state === 'restarting';
  }
  return false;
}

/**
 * Returns a new array with only the containers that should receive the
 * given action, preserving order. Never mutates the input.
 *
 * @param {Array<Object>} containers
 * @param {string} action
 * @returns {Array<Object>}
 */
export function filterActionable(containers, action) {
  if (!Array.isArray(containers)) return [];
  return containers.filter((container) => isActionable(container, action));
}

/**
 * Applies an action to several containers sequentially, reporting progress.
 * A failure never stops the batch: every container is attempted and the
 * failures are reported at the end.
 *
 * @param {Array<Object>} containers
 * @param {(id: string) => Promise<void>} actionFn
 * @param {Object} [handlers]
 * @param {(done: number, total: number, current: string) => void} [handlers.onProgress]
 * @returns {Promise<{ ok: string[], failed: Array<{name: string, error: string}> }>}
 */
export async function applyToContainers(containers, actionFn, handlers = {}) {
  const list = Array.isArray(containers) ? containers : [];
  const ok = [];
  const failed = [];
  for (let index = 0; index < list.length; index += 1) {
    const container = list[index];
    const currentName =
      typeof container?.name === 'string' ? container.name : '';
    handlers?.onProgress?.(index, list.length, currentName);
    try {
      await actionFn(container?.id);
      ok.push(container?.id);
    } catch (err) {
      const error =
        typeof err?.message === 'string' ? err.message : String(err ?? '');
      failed.push({ name: currentName, error });
    }
  }
  return { ok, failed };
}
