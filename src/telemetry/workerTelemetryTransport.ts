import type { TraceEntry } from "./trace";
import {
  TelemetryEventChannel,
  type TelemetryTransport,
  type TelemetryTransportEventType,
  type TelemetryTransportListener,
} from "./transport";
import type {
  ProducerWorkerCommand,
  ProducerWorkerEvent,
} from "../workers/producerProtocol";

interface ProducerWorkerMessageEvent {
  readonly data: ProducerWorkerEvent;
}

export interface ProducerWorkerClient {
  postMessage(command: ProducerWorkerCommand): void;
  addEventListener(
    type: "message",
    listener: (event: ProducerWorkerMessageEvent) => void,
  ): void;
  removeEventListener(
    type: "message",
    listener: (event: ProducerWorkerMessageEvent) => void,
  ): void;
  terminate(): void;
}

export interface WorkerTelemetryTransportOptions {
  readonly runId: number;
  readonly trace: readonly TraceEntry[];
  readonly worker?: ProducerWorkerClient;
  readonly nowMilliseconds?: () => number;
}

/** Creates the real browser worker that owns trace replay. */
function createBrowserProducerWorker(): ProducerWorkerClient {
  return new Worker(new URL("../workers/producer.worker.ts", import.meta.url), {
    type: "module",
  }) as unknown as ProducerWorkerClient;
}

/** Main-thread transport backed by the dedicated replay-producer worker. */
export class WorkerTelemetryTransport implements TelemetryTransport {
  private readonly channel = new TelemetryEventChannel();
  private readonly runId: number;
  private readonly worker: ProducerWorkerClient;
  private readonly nowMilliseconds: () => number;
  private disposed = false;
  private readonly handleWorkerMessage = (
    messageEvent: ProducerWorkerMessageEvent,
  ): void => {
    if (this.disposed) return;
    this.handleWorkerEvent(messageEvent.data);
  };

  constructor(options: WorkerTelemetryTransportOptions) {
    this.runId = options.runId;
    this.worker = options.worker ?? createBrowserProducerWorker();
    this.nowMilliseconds =
      options.nowMilliseconds ?? (() => globalThis.performance.now());

    // Listen before configuring so even an immediate worker response is seen.
    this.worker.addEventListener("message", this.handleWorkerMessage);

    // Dispatch an initial "configure" ProducerWorkerCommand to configure the run
    this.worker.postMessage({
      type: "configure",
      runId: this.runId,
      trace: options.trace,
    });
  }

  subscribe<T extends TelemetryTransportEventType>(
    type: T,
    listener: TelemetryTransportListener<T>,
  ): () => void {
    if (this.disposed) return () => {};
    return this.channel.subscribe(type, listener);
  }

  start(): void {
    this.postLifecycleCommand("start");
  }

  pause(): void {
    this.postLifecycleCommand("pause");
  }

  reset(): void {
    this.postLifecycleCommand("reset");
  }

  stop(): void {
    this.postLifecycleCommand("stop");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // remove the exact stored message listener
    this.worker.removeEventListener("message", this.handleWorkerMessage);
    // terminate the worker
    this.worker.terminate();
    // clear all subscribers
    this.channel.clear();
  }

  private postLifecycleCommand(
    type: "start" | "pause" | "reset" | "stop",
  ): void {
    if (this.disposed) return;
    this.worker.postMessage({ type, runId: this.runId });
  }

  private handleWorkerEvent(event: ProducerWorkerEvent): void {
    if (event.runId !== null && this.runId !== event.runId) return;

    switch (event.type) {
      case "ready":
      case "complete":
        this.channel.publish({
          type: "state",
          runId: event.runId,
          state: event.type,
        });
        break;
      case "state":
        this.channel.publish({
          type: "state",
          runId: event.runId,
          state: event.state,
        });
        break;
      case "telemetry":
        this.channel.publish({
          type: "telemetry",
          runId: event.runId,
          json: event.json,
          receivedAtMilliseconds: this.nowMilliseconds(),
        });
        break;
      case "progress":
        this.channel.publish({
          type: "progress",
          runId: event.runId,
          postedCount: event.postedCount,
          totalCount: event.totalCount,
        });
        break;
      case "error":
        this.channel.publish({
          type: "error",
          runId: event.runId,
          message: event.message,
        });
        break;
      default:
        this.assertNever(event);
        return;
    }
  }

  private assertNever(value: never) {
    throw new Error(`Unhandled ProducerWorkerEvent type: ${value}`);
  }
}
