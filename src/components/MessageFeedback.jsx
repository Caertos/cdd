import React from 'react';
import { Box, Text } from 'ink';
import PropTypes from 'prop-types';
import { sanitizeTerminalText } from '../helpers/sanitizeTerminalText.js';

/**
 * Small component that shows a feedback message in the UI.
 *
 * @param {Object} props
 * @param {string} props.message - Message to display. If falsy, component returns null.
 * @param {string} [props.color] - Optional color name for the message text.
 * @param {boolean} [props.singleLine=false] - Truncate the message to one row
 *   instead of wrapping, for layouts that reserve a single row for it.
 * @returns {JSX.Element|null}
 */
export default function MessageFeedback({
  message,
  color,
  singleLine = false,
}) {
  if (!message) return null;
  return (
    <Box marginBottom={singleLine ? 0 : 1}>
      {/* The message often quotes a daemon error, so it is not CDD's own
          wording: its control sequences are removed before it is shown. */}
      <Text color={color} wrap={singleLine ? 'truncate-end' : undefined}>
        {sanitizeTerminalText(message)}
      </Text>
    </Box>
  );
}

MessageFeedback.propTypes = {
  message: PropTypes.string,
  color: PropTypes.string,
  singleLine: PropTypes.bool,
};
