import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * Write an executable Node script into `dir`.
 *
 * The shebang uses the absolute path of the running Node binary so the script
 * still starts when PATH is replaced by a directory that contains no `node`.
 *
 * @param {string} dir
 * @param {string} name - Executable name, e.g. `docker` or `docker-compose`
 * @param {string} script - Node script source (CommonJS); shebang optional
 * @returns {string} Absolute path of the written executable
 */
export function writeFakeExecutable(dir, name, script) {
  const file = join(dir, name);
  const source = script.startsWith('#!')
    ? script
    : `#!${process.execPath}\n${script}`;
  writeFileSync(file, source, { mode: 0o755 });
  chmodSync(file, 0o755);
  return file;
}

/**
 * Prepend (or replace) PATH with a fake bin directory.
 *
 * @param {string} dir
 * @param {Object} [options]
 * @param {boolean} [options.replace=false] - Use only `dir` in PATH
 * @returns {() => void} Restores the previous PATH
 */
export function installFakePath(dir, { replace = false } = {}) {
  const previous = process.env.PATH;
  if (replace) {
    process.env.PATH = dir;
  } else {
    process.env.PATH =
      previous && previous.length > 0
        ? `${dir}${delimiter}${previous}`
        : dir;
  }
  return () => {
    if (previous === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = previous;
    }
  };
}

/**
 * Create a temporary directory for fake Docker executables.
 *
 * @returns {{
 *   dir: string,
 *   write: (name: string, script: string) => string,
 *   install: (options?: { replace?: boolean }) => () => void,
 *   cleanup: () => void
 * }}
 */
export function createFakeDockerEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'cdd-fake-docker-'));
  return {
    dir,
    write(name, script) {
      return writeFakeExecutable(dir, name, script);
    },
    install(options) {
      return installFakePath(dir, options);
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
