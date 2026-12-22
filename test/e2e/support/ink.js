import { EventEmitter } from 'node:events';
import { render as inkRender } from 'ink';

/** Default terminal width, matching ink-testing-library's stdout. */
export const DEFAULT_COLUMNS = 100;

class TestStdout extends EventEmitter {
  constructor(columns) {
    super();
    this._columns = columns;
    this.frames = [];
    this._lastFrame = undefined;
  }

  get columns() {
    return this._columns;
  }

  write = (frame) => {
    this.frames.push(frame);
    this._lastFrame = frame;
  };

  lastFrame = () => this._lastFrame;
}

class TestStderr extends EventEmitter {
  frames = [];

  _lastFrame = undefined;

  write = (frame) => {
    this.frames.push(frame);
    this._lastFrame = frame;
  };

  lastFrame = () => this._lastFrame;
}

class TestStdin extends EventEmitter {
  isTTY = true;

  data = null;

  constructor(options = {}) {
    super();
    this.isTTY = options.isTTY ?? true;
  }

  write = (data) => {
    this.data = data;
    this.emit('readable');
    this.emit('data', data);
  };

  setEncoding() {}

  setRawMode() {}

  resume() {}

  pause() {}

  ref() {}

  unref() {}

  read = () => {
    const { data } = this;
    this.data = null;
    return data;
  };
}

/** Byte sequences a real terminal sends; these are the ones Ink knows how to parse. */
export const KEY = {
  enter: '\r',
  escape: '\u001b',
  tab: '\t',
  backspace: '\u007f',
  up: '\u001b[A',
  down: '\u001b[B',
  left: '\u001b[D',
  right: '\u001b[C',
  pageUp: '\u001b[5~',
  pageDown: '\u001b[6~',
  ctrlG: '\u0007',
  ctrlU: '\u0015',
  ctrlC: '\u0003',
  home: '\u001b[H',
  ctrlR: '\u0012',
};

// ANSI escape-sequence stripper (strip-ansi equivalent). Control characters
// are interpolated from their code points so the source holds none raw.
const ESC = String.fromCharCode(0x1b);
const CSI = String.fromCharCode(0x9b);
const BEL = String.fromCharCode(0x07);
const ANSI = new RegExp(
  `[${ESC}${CSI}][[\\]()#;?]*(?:(?:(?:[a-zA-Z\\d]*(?:;[-a-zA-Z\\d/#&.:=?%@~_]*)*)?${BEL})|(?:(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]))`,
  'g'
);

export const stripAnsi = (s) => String(s ?? '').replace(ANSI, '');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Renders an Ink element and returns a driver with keyboard input and waits.
 * Remember to call `unmount()` in afterEach: App keeps intervals alive
 * (useContainers every 3 s, useSharedContainerStats every 1.5 s).
 */
export function renderApp(element, { columns = DEFAULT_COLUMNS } = {}) {
  const stdout = new TestStdout(columns);
  const stderr = new TestStderr();
  const stdin = new TestStdin();
  const rendered = inkRender(element, {
    stdout,
    stderr,
    stdin,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  const instance = {
    ...rendered,
    stdout,
    stderr,
    stdin,
    frames: stdout.frames,
    lastFrame: stdout.lastFrame,
  };

  const driver = {
    ...instance,

    /** Current frame, without ANSI codes. */
    frame: () => stripAnsi(instance.lastFrame()),

    /** Every rendered frame — useful for debugging a failure. */
    history: () => instance.frames.map(stripAnsi),

    /**
     * Sends raw keys: `await press(KEY.down, KEY.enter)`.
     * Async on purpose: every key gets a settle delay so React re-renders
     * before the next input, and ESC is given extra time because Ink holds a
     * lone escape byte "pending" for ~20 ms (its escape-flush timer) before
     * emitting it. Without the delay, Esc followed immediately by another key
     * is merged into a single escape sequence.
     */
    async press(...keys) {
      for (const k of keys) {
        instance.stdin.write(k);
        await delay(k === KEY.escape ? 40 : 25);
      }
      return driver;
    },

    /**
     * Types character by character (like a person). Needed because step 0
     * recalculates suggestions on every keystroke.
     */
    async type(text, { perKeyDelay = 15 } = {}) {
      for (const ch of text) {
        instance.stdin.write(ch);
        await delay(perKeyDelay);
      }
      return driver;
    },

    /** Waits until the predicate holds over the frame. */
    async waitFor(predicate, opts = {}) {
      const { timeout = 15000, interval = 50, label = 'the condition' } = opts;
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        if (predicate(driver.frame())) return driver.frame();
        await delay(interval);
      }
      throw new Error(
        `Timed out waiting for ${label} after ${timeout} ms.\nLast frame:\n${driver.frame()}`
      );
    },

    /** Waits for a piece of text to appear in the frame. */
    waitForText(needle, opts = {}) {
      return driver.waitFor((f) => f.includes(needle), {
        ...opts,
        label: `the text "${needle}"`,
      });
    },

    /** Waits for a piece of text to disappear from the frame. */
    waitForTextGone(needle, opts = {}) {
      return driver.waitFor((f) => !f.includes(needle), {
        ...opts,
        label: `"${needle}" to disappear`,
      });
    },
  };

  return driver;
}
