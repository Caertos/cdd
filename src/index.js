#!/usr/bin/env node
/**
 * Entry point for the CDD CLI application.
 *
 * @module index
 * @example
 * // Run the CLI
 * node index.js
 */

import React from 'react';
import { render } from 'ink';
import App from './App.jsx';
import { logger } from './helpers/logger.js';
import { setInkApp } from './helpers/appState.js';
import { terminateActiveComposeProcessesSync } from './helpers/composeService.js';

process.on('uncaughtException', (err) =>
  logger.error('Uncaught exception', err)
);
process.on('unhandledRejection', (reason) =>
  logger.error('Unhandled rejection', reason)
);

const cleanupComposeProcesses = () => {
  try {
    terminateActiveComposeProcessesSync();
  } catch {
    // Best effort during shutdown: never block the exit path.
  }
};

process.on('exit', cleanupComposeProcesses);
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) {
  process.on(signal, () => {
    cleanupComposeProcesses();
    process.exit(0);
  });
}

console.clear();
const inkApp = render(<App />, { exitOnCtrlC: false });
setInkApp(inkApp);
