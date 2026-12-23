import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A missing opener (xdg-open on a headless Linux box) is reported as an async
// 'error' event on the child process, not a throw. An EventEmitter without an
// 'error' listener throws on emit, which is what crashed `pga login`.

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));

import { openBrowser } from '../src/cli/device-flow.js';

const original = process.platform;
const setPlatform = (value: string) => Object.defineProperty(process, 'platform', { value });

describe('openBrowser', () => {
  beforeEach(() => spawn.mockReset());
  afterEach(() => setPlatform(original));

  it.each([
    ['linux', 'xdg-open'],
    ['darwin', 'open'],
    ['win32', 'cmd'],
  ])('launches %s with %s', (platform, bin) => {
    setPlatform(platform);
    spawn.mockReturnValue(Object.assign(new EventEmitter(), { unref: vi.fn() }));
    openBrowser('https://app.panguard.ai/device');
    expect(spawn.mock.calls[0]?.[0]).toBe(bin);
  });

  it.each(['linux', 'darwin', 'win32'])('does not crash when the opener is missing (%s)', (platform) => {
    setPlatform(platform);
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    spawn.mockReturnValue(child);
    openBrowser('https://app.panguard.ai/device');
    const err = Object.assign(new Error('spawn xdg-open ENOENT'), { code: 'ENOENT' });
    expect(() => child.emit('error', err)).not.toThrow();
  });
});
