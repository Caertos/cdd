import { sanitizeTerminalText } from './sanitizeTerminalText.js';

/** Leading header Docker puts on its own errors: `(HTTP code 500) server error - `. */
const DOCKER_HTTP_PREFIX = /^\(HTTP code \d+\)\s+.*?\s+-\s+/u;

/** Word boundary Docker uses to separate the header from the useful reason. */
const REASON_SEPARATOR = ': ';

/** Default cap for a batch failure reason, ellipsis included. */
const DEFAULT_SHORT_REASON_MAX = 32;

/**
 * Compact, single-line reason for a failed batch attempt: terminal controls
 * removed, whitespace collapsed and the result capped so the message stays
 * readable on one terminal row.
 *
 * Docker errors arrive with noise in front — `(HTTP code 500) server error - `
 * — so the header is stripped first. When the remaining reason still does not
 * fit, the tail after the last fitting `": "` separator is preferred (e.g.
 * `Bind for 0.0.0.0:18080 failed: port is already allocated` becomes
 * `port is already allocated`), so the user sees the cause instead of only
 * the beginning of the prefix.
 *
 * @param {unknown} error
 * @param {number} [maxLength] - Maximum code points returned, ellipsis included
 * @returns {string}
 */
export function shortReason(error, maxLength = DEFAULT_SHORT_REASON_MAX) {
  if (typeof error !== 'string') return '';
  const cleaned = sanitizeTerminalText(error).replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';

  const stripped = cleaned.replace(DOCKER_HTTP_PREFIX, '');
  const text = stripped || cleaned;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;

  const separatorIndexes = [];
  for (
    let at = text.indexOf(REASON_SEPARATOR);
    at !== -1;
    at = text.indexOf(REASON_SEPARATOR, at + 1)
  ) {
    separatorIndexes.push(at);
  }
  const multipleSeparators = separatorIndexes.length > 1;
  for (let i = separatorIndexes.length - 1; i >= 0; i -= 1) {
    const tail = text.slice(separatorIndexes[i] + REASON_SEPARATOR.length);
    const tailChars = Array.from(tail);
    if (tailChars.length === 0 || tailChars.length > maxLength) continue;
    // A single short tail (e.g. just `cddt-no-existe`) loses the context the
    // truncated prefix still gave; keep the header unless the tail is long
    // enough or the message has several separators to choose from.
    if (multipleSeparators || tailChars.length > Math.floor(maxLength / 2)) {
      return tail;
    }
  }

  return `${chars.slice(0, maxLength - 1).join('')}…`;
}

/**
 * Prefix a failure message, without ever doubling the prefix.
 *
 * The service layer already wraps Docker's own words ("Error creating
 * container: (HTTP code 409)..."), and the UI wants to say what it was
 * attempting. Concatenating both produced sentences like "Error creating
 * container: Error creating container: (HTTP code 409)...".
 *
 * @param {string} prefix - e.g. 'Error creating container'
 * @param {string} message - The error's message, prefixed or not
 * @returns {string}
 */
export function withContext(prefix, message) {
  const text = message == null ? '' : String(message);
  if (text.startsWith(prefix)) return text;
  return text ? `${prefix}: ${text}` : prefix;
}
