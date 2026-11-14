import type { ProducerReplayRuntime } from "./producerReplayEngine";

interface ProducerWorkerRuntimeScope {
  performance: { now(): number };
  setTimeout(callback: () => void, delayMilliseconds: number): number;
  clearTimeout(handle: number): void;
}

/**
 * Adapts the real worker clock and timer APIs to the small runtime surface the
 * replay engine understands.
 */
export function createProducerWorkerRuntime(
  scope: ProducerWorkerRuntimeScope,
): ProducerReplayRuntime {
  return {
    nowMilliseconds: () => {
      return scope.performance.now();
    },
    schedule: (callback: () => void, delayMilliseconds: number) => {
      return scope.setTimeout(callback, delayMilliseconds);
    },
    cancel: (handle: number) => {
      scope.clearTimeout(handle);
    },
  };
}
