import { ClientTelemetryStore } from "../state/clientTelemetryStore";
import type { ClientWorldState } from "../state/clientWorldState";
import type { TraceEntry } from "../telemetry/trace";
import type { TelemetryTransport, TelemetryTransportState } from "../telemetry/transport";
import { WorkerTelemetryTransport } from "../telemetry/workerTelemetryTransport";

export interface ReplaySessionSnapshot {
  readonly state: TelemetryTransportState;
  readonly postedCount: number;
  readonly totalCount: number;
  readonly receivedCount: number;
  readonly appliedCount: number;
  readonly appliedEntityUpdateCount: number;
  readonly rejectedCount: number;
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
  private appliedCount = 0;
  private appliedEntityUpdateCount = 0;
  private rejectedCount = 0;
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
          const result = this.store.consume(event.json, event.receivedAtMilliseconds);
          if (result?.status === "applied") {
            this.appliedCount++;
            this.appliedEntityUpdateCount += result.appliedEntityUpdateCount;
          } else if (result?.status === "rejected") {
            this.rejectedCount++;
          }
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
    this.appliedCount = 0;
    this.appliedEntityUpdateCount = 0;
    this.rejectedCount = 0;
    this.error = undefined;
    this.transport.reset();
  }

  stop(): void {
    if (!this.disposed && ["ready", "running", "paused"].includes(this.state)) {
      this.transport.stop();
    }
  }

  /** Borrow the current client world for reading; the store owns its mutations. */
  getClientState(): ClientWorldState | undefined {
    return this.store.getState();
  }

  /** Notify a renderer only when client state changes, including when reset clears it. */
  subscribeClientState(listener: (state: ClientWorldState | undefined) => void): () => void {
    if (this.disposed) return () => {};

    let previousState = this.store.getState();
    // Accepted deltas mutate the same state object, so retain its sequence separately.
    let previousSequence = previousState?.lastAppliedSequenceNumber;

    return this.store.subscribe(() => {
      const state = this.store.getState();
      const sequence = state?.lastAppliedSequenceNumber;
      if (state === previousState && sequence === previousSequence) return;

      previousState = state;
      previousSequence = sequence;
      listener(state);
    });
  }

  getSnapshot(): ReplaySessionSnapshot {
    const health = this.store.getHealth();
    const timing = health.receiveTiming;
    return {
      state: this.state,
      postedCount: this.postedCount,
      totalCount: this.totalCount,
      receivedCount: this.receivedCount,
      appliedCount: this.appliedCount,
      appliedEntityUpdateCount: this.appliedEntityUpdateCount,
      rejectedCount: this.rejectedCount,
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
