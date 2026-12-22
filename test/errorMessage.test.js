/**
 * @jest-environment node
 */
import { withContext, shortReason } from '../src/helpers/errorMessage.js';

describe('withContext', () => {
  test('prefixes a bare message', () => {
    expect(withContext('Error creating container', 'pull access denied')).toBe(
      'Error creating container: pull access denied'
    );
  });

  test('does not double a prefix the service already added', () => {
    // The bug: "Error creating container: Error creating container: …".
    expect(
      withContext(
        'Error creating container',
        'Error creating container: (HTTP code 409) conflict'
      )
    ).toBe('Error creating container: (HTTP code 409) conflict');
  });

  test('a message that merely starts with the same word is still prefixed', () => {
    // Only an exact prefix match counts, not a shared first word.
    expect(withContext('Error creating container', 'Error creating cont')).toBe(
      'Error creating container: Error creating cont'
    );
  });

  test('handles the erase path, which doubled the same way', () => {
    expect(
      withContext(
        'Failed to erase container',
        'Error removing container: no such container'
      )
    ).toBe('Failed to erase container: Error removing container: no such container');
  });

  test('an empty message yields the prefix alone', () => {
    expect(withContext('Error creating container', '')).toBe(
      'Error creating container'
    );
  });

  test('a missing message does not print "null"', () => {
    expect(withContext('Error creating container', null)).toBe(
      'Error creating container'
    );
    expect(withContext('Error creating container', undefined)).not.toContain(
      'undefined'
    );
  });

  test('it never leaves the user without the reason', () => {
    const daemon = '(HTTP code 409) conflict';
    for (const prefix of [
      'Error creating container',
      'Failed to erase container',
      'Failed to stop container',
    ]) {
      const out = withContext(prefix, daemon);
      expect(out).toContain(daemon);
      expect(out.split(prefix).length - 1).toBeLessThanOrEqual(1);
    }
  });
});

describe('shortReason', () => {
  const HTTP_500_PORT =
    '(HTTP code 500) server error - failed to set up container networking: driver failed programming external connectivity on endpoint NOMBRE (HASH64): Bind for 0.0.0.0:18080 failed: port is already allocated';
  const HTTP_404_NO_SUCH =
    '(HTTP code 404) no such container - No such container: cddt-no-existe';
  const TIMEOUT = 'Operation timed out.';

  test('strips the HTTP prefix and keeps the final reason of a port clash', () => {
    expect(shortReason(HTTP_500_PORT)).toBe('port is already allocated');
  });

  test('strips the HTTP prefix of a missing container without losing the name', () => {
    const out = shortReason(HTTP_404_NO_SUCH);
    expect(out).toBe('No such container: cddt-no-exis…');
    expect(Array.from(out)).toHaveLength(32);
    expect(out).not.toContain('HTTP code');
  });

  test('returns a short timeout unchanged', () => {
    expect(shortReason(TIMEOUT)).toBe('Operation timed out.');
  });

  test('strips the prefix even when the remaining reason fits', () => {
    expect(
      shortReason('(HTTP code 409) conflict - name already in use')
    ).toBe('name already in use');
  });

  test('takes a long tail after a single separator when it exceeds half the cap', () => {
    const longSingle =
      '(HTTP code 500) server error - endpoint setup failed here: port is already allocated';
    expect(shortReason(longSingle)).toBe('port is already allocated');
  });

  test('takes a short final tail only when the message has several separators', () => {
    expect(
      shortReason('a much longer prefix: second part: tiny')
    ).toBe('tiny');
  });

  test('fallback truncates a non-Docker long message from the start', () => {
    const out = shortReason('a'.repeat(40));
    expect(out).toBe(`${'a'.repeat(31)}…`);
    expect(Array.from(out)).toHaveLength(32);
  });

  test('counts code points, not UTF-16 units', () => {
    const out = shortReason('😀'.repeat(40));
    expect(out).toBe(`${'😀'.repeat(31)}…`);
    expect(Array.from(out)).toHaveLength(32);
  });

  test('non-string input yields an empty string', () => {
    for (const input of [null, undefined, 42, {}, ['boom']]) {
      expect(shortReason(input)).toBe('');
    }
  });

  test('removes control characters and collapses whitespace and newlines', () => {
    expect(shortReason('  failed\x1b[31m\n\tto   start  ')).toBe(
      'failed to start'
    );
  });

  test('supports a custom maxLength', () => {
    expect(shortReason('abcdef', 4)).toBe('abc…');
  });
});