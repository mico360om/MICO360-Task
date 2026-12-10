import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { installProcessSafetyNet, type SafetyNetProcess } from './process-safety-net';

// 1.34.1 (review 7 Dec 2026, row 57): an error nobody caught is recorded; a rejection never stops the server.
function fakeProcess() {
  const proc = new EventEmitter();
  return { proc, net: proc as unknown as SafetyNetProcess };
}

describe('installProcessSafetyNet', () => {
  it('records an unhandled rejection and keeps running', () => {
    const { proc, net } = fakeProcess();
    const log = vi.fn();
    const exit = vi.fn();
    const stop = vi.fn();
    installProcessSafetyNet(net, { log, exit, stop: () => stop });
    const err = new Error('a background job forgot its catch');
    proc.emit('unhandledRejection', err);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('unhandled promise rejection'), { err });
    expect(stop).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('records an uncaught exception, then stops gracefully with exit code 1', () => {
    const { proc, net } = fakeProcess();
    const log = vi.fn();
    const exit = vi.fn();
    const stop = vi.fn();
    installProcessSafetyNet(net, { log, exit, stop: () => stop });
    const err = new Error('thrown in a timer');
    proc.emit('uncaughtException', err);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('uncaught exception'), { err });
    expect(stop).toHaveBeenCalledWith('uncaughtException', 1);
    expect(exit).not.toHaveBeenCalled();
  });

  it('ends at once with code 1 when the graceful stop is not ready yet, even if recording fails', () => {
    const { proc, net } = fakeProcess();
    const exit = vi.fn();
    installProcessSafetyNet(net, { log: () => { throw new Error('log down'); }, exit, stop: () => null });
    proc.emit('uncaughtException', new Error('early'));
    expect(exit).toHaveBeenCalledWith(1);
  });
});
