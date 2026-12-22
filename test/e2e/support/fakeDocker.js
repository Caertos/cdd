/**
 * Fake Docker executable helpers for the real-Ink e2e suites.
 *
 * Re-exports the generic executable/PATH helpers from the unit-test support
 * module and adds a small installer that writes a fake `docker` binary and
 * prepends its directory to PATH for the duration of a test.
 */
import { createFakeDockerEnv } from '../../support/fakeDocker.js';

export {
  writeFakeExecutable,
  installFakePath,
  createFakeDockerEnv,
} from '../../support/fakeDocker.js';

/**
 * Install a fake `docker` executable in a fresh temp directory prepended to
 * PATH. The returned cleanup restores PATH and removes the temp directory.
 *
 * @param {string} script - CommonJS Node script source (shebang optional)
 * @param {Object} [options]
 * @param {boolean} [options.replace=false] - Use only the temp dir in PATH
 * @returns {{ dir: string, cleanup: () => void }}
 */
export function installFakeDocker(script, { replace = false } = {}) {
  const env = createFakeDockerEnv();
  env.write('docker', script);
  const restore = env.install({ replace });
  return {
    dir: env.dir,
    cleanup() {
      try {
        restore();
      } finally {
        env.cleanup();
      }
    },
  };
}
