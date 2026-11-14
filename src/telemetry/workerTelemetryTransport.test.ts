import { describe, expect, it } from "vitest";

import type { TraceEntry } from "./trace";
import type { TelemetryTransportEvent } from "./transport";
import type {
  ProducerWorkerClient,
  WorkerTelemetryTransportOptions,
} from "./workerTelemetryTransport";
import { WorkerTelemetryTransport } from "./workerTelemetryTransport";
import type {
  ProducerWorkerCommand,
  ProducerWorkerEvent,
} from "../workers/producerProtocol";

const TRACE: readonly TraceEntry[] = [
  { scheduledOffsetMicroseconds: 0, json: '{"kind":"snapshot"}' },
];

class FakeProducerWorker implements ProducerWorkerClient {
  readonly postedCommands: ProducerWorkerCommand[] = [];
  private messageListener:
    | ((event: { readonly data: ProducerWorkerEvent }) => void)
    | undefined;

  postMessage(command: ProducerWorkerCommand): void {
    this.postedCommands.push(command);
  }

  addEventListener(
    _type: "message",
    listener: (event: { readonly data: ProducerWorkerEvent }) => void,
  ): void {
    this.messageListener = listener;
  }

  removeEventListener(): void {}

  terminate(): void {}

  emit(event: ProducerWorkerEvent): void {
    if (this.messageListener === undefined) {
      throw new Error("worker message listener is not registered");
    }
    this.messageListener({ data: event });
  }
}

function createTransport() {
  const worker = new FakeProducerWorker();
  const options: WorkerTelemetryTransportOptions = {
    runId: 7,
    trace: TRACE,
    worker,
    nowMilliseconds: () => 123.5,
  };

  return {
    worker,
    transport: new WorkerTelemetryTransport(options),
  };
}

describe("WorkerTelemetryTransport command forwarding", () => {
  it("configures its worker immediately", () => {
    const { worker } = createTransport();

    expect(worker.postedCommands).toEqual([
      { type: "configure", runId: 7, trace: TRACE },
    ]);
  });

  it("forwards lifecycle requests for its run", () => {
    const { transport, worker } = createTransport();
    worker.postedCommands.length = 0;

    transport.start();
    transport.pause();
    transport.reset();
    transport.stop();

    expect(worker.postedCommands).toEqual([
      { type: "start", runId: 7 },
      { type: "pause", runId: 7 },
      { type: "reset", runId: 7 },
      { type: "stop", runId: 7 },
    ]);
  });
});

describe("WorkerTelemetryTransport event translation", () => {
  it("publishes current-run telemetry with its main-thread receipt time", () => {
    const { transport, worker } = createTransport();
    const received: TelemetryTransportEvent[] = [];
    transport.subscribe("telemetry", (event) => received.push(event));

    worker.emit({ type: "telemetry", runId: 6, json: '"stale"' });
    worker.emit({ type: "telemetry", runId: 7, json: '"current"' });

    expect(received).toEqual([
      {
        type: "telemetry",
        runId: 7,
        json: '"current"',
        receivedAtMilliseconds: 123.5,
      },
    ]);
  });

  it("translates lifecycle, progress, completion, and run errors", () => {
    const { transport, worker } = createTransport();
    const received: TelemetryTransportEvent[] = [];
    transport.subscribe("state", (event) => received.push(event));
    transport.subscribe("progress", (event) => received.push(event));
    transport.subscribe("error", (event) => received.push(event));

    worker.emit({ type: "ready", runId: 7, totalCount: 10 });
    worker.emit({ type: "state", runId: 7, state: "running" });
    worker.emit({
      type: "progress",
      runId: 7,
      postedCount: 4,
      totalCount: 10,
    });
    worker.emit({ type: "complete", runId: 7, postedCount: 10 });
    worker.emit({ type: "error", runId: 7, message: "run failed" });

    expect(received).toEqual([
      { type: "state", runId: 7, state: "ready" },
      { type: "state", runId: 7, state: "running" },
      { type: "progress", runId: 7, postedCount: 4, totalCount: 10 },
      { type: "state", runId: 7, state: "complete" },
      { type: "error", runId: 7, message: "run failed" },
    ]);
  });

  it("publishes protocol errors that have no trustworthy run identity", () => {
    const { transport, worker } = createTransport();
    const received: TelemetryTransportEvent[] = [];
    transport.subscribe("error", (event) => received.push(event));

    worker.emit({
      type: "error",
      runId: null,
      message: "invalid producer worker command",
    });

    expect(received).toEqual([
      {
        type: "error",
        runId: null,
        message: "invalid producer worker command",
      },
    ]);
  });
});
