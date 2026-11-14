import {
  type ProducerWorkerEvent,
  isProducerWorkerCommand,
} from "./producerProtocol";
import { ProducerReplayEngine } from "./producerReplayEngine";
import { createProducerWorkerRuntime } from "./producerWorkerRuntime";

interface ProducerWorkerMessageEvent {
  readonly data: unknown;
}

export interface ProducerWorkerScope {
  performance: { now(): number };
  setTimeout(callback: () => void, delayMilliseconds: number): number;
  clearTimeout(handle: number): void;
  postMessage(event: ProducerWorkerEvent): void;
  addEventListener(
    type: "message",
    listener: (event: ProducerWorkerMessageEvent) => void,
  ): void;
}

/** Connects the replay engine to a worker-like message and timer environment. */
export function connectProducerWorker(scope: ProducerWorkerScope): void {
  const runtime = createProducerWorkerRuntime(scope);
  const engine = new ProducerReplayEngine(emit, runtime);

  // The worker emits ProducerWorkerEvents
  function emit(event: ProducerWorkerEvent): void {
    scope.postMessage(event);
  }

  // The worker listens for ProducerWorkerCommands
  scope.addEventListener("message", (event: ProducerWorkerMessageEvent) => {
    if (isProducerWorkerCommand(event.data)) {
      engine.handle(event.data);
    } else {
      scope.postMessage({
        type: "error",
        runId: null,
        message: "invalid producer worker command",
      });
    }
  });
}
