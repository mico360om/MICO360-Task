/**
 * 1.34.1 (review 7 Dec 2026, row 57): there was no safety net for an error nobody caught in background work —
 * one missed promise rejection would have stopped the server for everyone, with nothing in the Error log.
 *  - unhandledRejection: recorded (the Error log) and the server keeps running.
 *  - uncaughtException: recorded, then the usual graceful stop (lib/shutdown) with exit code 1, so the host
 *    starts it again: after a thrown error nobody caught, the process may be in a broken state.
 * Recording never throws past here.
 */
export interface SafetyNetProcess {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  on(event: 'uncaughtException', listener: (err: Error) => void): unknown;
}

export interface SafetyNetDeps {
  log: (message: string, meta: Record<string, unknown>) => void;
  /** The graceful stop; null until it exists (start-up), then the process ends at once with code 1. */
  stop: () => ((reason: string, exitCode: number) => unknown) | null;
  exit: (code: number) => void;
}

export function installProcessSafetyNet(proc: SafetyNetProcess, deps: SafetyNetDeps): void {
  const record = (message: string, err: unknown) => {
    try {
      deps.log(message, { err });
    } catch {
      // Recording can never make it worse.
    }
  };
  proc.on('unhandledRejection', (reason) => record('unhandled promise rejection (the server keeps running)', reason));
  proc.on('uncaughtException', (err) => {
    record('uncaught exception (the server stops and is started again)', err);
    const stop = deps.stop();
    if (stop) void stop('uncaughtException', 1);
    else deps.exit(1);
  });
}
