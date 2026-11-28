import { ClientTelemetryStore } from "../state/clientTelemetryStore";
import type { TraceEntry } from "../telemetry/trace";
import type { TelemetryTransport, TelemetryTransportState } from "../telemetry/transport";
import { WorkerTelemetryTransport } from "../telemetry/workerTelemetryTransport";

export interface ReplaySessionSnapshot {
  readonly state: TelemetryTransportState;
  readonly postedCount: number;
  readonly totalCount: number;
  readonly receivedCount: number;
  readonly lateMessageCount: number;
  readonly latestLatenessMicroseconds: number;
  readonly needsSnapshot: boolean;
  readonly clientTick: number | undefined;
  readonly error: string | undefined;
}

/** Owns one finite worker replay and its reconstructed client world. */
export class ReplaySession {
  private readonly transport: TelemetryTransport;
  private readonly store = new ClientTelemetryStore();
  private readonly unsubscribers: Array<() => void> = [];
  private state: TelemetryTransportState = "idle";
  private postedCount = 0;
  private receivedCount = 0;
  private error: string | undefined;
  private disposed = false;
  private readonly totalCount: number;

  constructor(trace: readonly TraceEntry[], runId: number, transport?: TelemetryTransport) {
    this.totalCount = trace.length;
    this.transport = transport ?? new WorkerTelemetryTransport({ trace, runId });

    this.unsubscribers.push(
      this.transport.subscribe("state", (event) => {
        if (this.disposed || event.runId !== runId) return;
        this.state = event.state;
      }),
      this.transport.subscribe("progress", (event) => {
        if (this.disposed || event.runId !== runId) return;
        this.postedCount = event.postedCount;
      }),
      this.transport.subscribe("telemetry", (event) => {
        if (this.disposed || event.runId !== runId) return;
        this.receivedCount++;
        if (this.error !== undefined) return;
        try {
          this.store.consume(event.json, event.receivedAtMilliseconds);
        } catch (error) {
          this.error = error instanceof Error ? error.message : "Telemetry ingestion failed";
          this.transport.stop();
        }
      }),
      this.transport.subscribe("error", (event) => {
        if (this.disposed || (event.runId !== null && event.runId !== runId)) return;
        this.error = event.message;
      }),
    );
  }

  start(): void {
    if (this.disposed || this.error !== undefined || (this.state !== "ready" && this.state !== "paused")) return;
    if (this.state === "paused") this.store.beginTimingSegment();
    this.transport.start();
  }

  pause(): void {
    if (!this.disposed && this.state === "running") this.transport.pause();
  }

  reset(): void {
    if (this.disposed) return;
    this.store.reset();
    this.postedCount = 0;
    this.receivedCount = 0;
    this.error = undefined;
    this.transport.reset();
  }

  stop(): void {
    if (!this.disposed && ["ready", "running", "paused"].includes(this.state)) {
      this.transport.stop();
    }
  }

  getSnapshot(): ReplaySessionSnapshot {
    const health = this.store.getHealth();
    const timing = health.receiveTiming;
    return {
      state: this.state,
      postedCount: this.postedCount,
      totalCount: this.totalCount,
      receivedCount: this.receivedCount,
      lateMessageCount: timing.lateMessageCount,
      latestLatenessMicroseconds: timing.latestLatenessMicroseconds,
      needsSnapshot: health.needsSnapshot,
      clientTick: this.store.getState()?.simulationTick,
      error: this.error,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.transport.dispose();
    this.store.dispose();
  }
}
