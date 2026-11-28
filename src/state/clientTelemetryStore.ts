import { decodeTelemetryMessageV1 } from "../telemetry/decoding";
import {
  decideDeltaAdmission,
  type TelemetryAdmissionReason,
} from "./telemetryAdmission";
import {
  TelemetrySequenceTracker,
  type TelemetrySequenceHealth,
} from "./telemetrySequenceTracker";
import {
  TelemetryTickBatchTracker,
  type TelemetryTickBatchHealth,
} from "./telemetryTickBatchTracker";
import {
  TelemetryReceiveTimingTracker,
  type TelemetryReceiveTimingHealth,
} from "./telemetryReceiveTimingTracker";
import {
  createClientWorldState,
  applyDeltaMessage,
  type ClientWorldState,
} from "./clientWorldState";

export type ClientTelemetryStoreListener = () => void;

export type ClientTelemetryIngestionResult =
  | {
      readonly status: "applied";
      readonly kind: "snapshot" | "delta";
      readonly appliedEntityUpdateCount: number;
    }
  | {
      readonly status: "rejected";
      readonly reason: TelemetryAdmissionReason;
    };

export interface ClientTelemetryHealth {
  readonly sequence: TelemetrySequenceHealth;
  readonly tickBatch: TelemetryTickBatchHealth;
  readonly receiveTiming: TelemetryReceiveTimingHealth;
  readonly needsSnapshot: boolean;
  readonly lastRejection: TelemetryAdmissionReason | undefined;
}

/** Owns the client-side world reconstructed exclusively from telemetry. */
export class ClientTelemetryStore {
  private state: ClientWorldState | undefined;
  private readonly listeners = new Set<ClientTelemetryStoreListener>();
  private readonly sequenceTracker = new TelemetrySequenceTracker();
  private readonly tickBatchTracker = new TelemetryTickBatchTracker();
  private readonly timingTracker = new TelemetryReceiveTimingTracker();
  private needsSnapshot = false;
  private lastRejection: TelemetryAdmissionReason | undefined;
  private disposed = false;

  getState(): ClientWorldState | undefined {
    return this.state;
  }

  getHealth(): ClientTelemetryHealth {
    return {
      sequence: this.sequenceTracker.getHealth(),
      tickBatch: this.tickBatchTracker.getHealth(),
      receiveTiming: this.timingTracker.getHealth(),
      needsSnapshot: this.needsSnapshot,
      lastRejection: this.lastRejection,
    };
  }

  /** Re-anchor receive timing after a replay pause without erasing totals. */
  beginTimingSegment(): void {
    if (this.disposed) return;
    this.timingTracker.beginSegment();
  }

  subscribe(listener: ClientTelemetryStoreListener): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Decodes one JSON string and reports whether it changed client state. */
  consume(json: string, receivedAtMilliseconds = performance.now()): ClientTelemetryIngestionResult | undefined {
    if (this.disposed) return;

    const telemetryMessage = decodeTelemetryMessageV1(json);
    if (!Number.isFinite(receivedAtMilliseconds) || receivedAtMilliseconds < 0) {
      throw new RangeError("receive time must be a non-negative finite number of milliseconds");
    }

    if (telemetryMessage.kind === "snapshot") {
      const nextState = createClientWorldState(telemetryMessage);
      this.clearHealth();
      this.sequenceTracker.observe(telemetryMessage.sequenceNumber);
      this.timingTracker.observe({
        scheduledDeliveryOffsetMicroseconds: telemetryMessage.scheduledDeliveryOffsetMicroseconds,
        receivedAtMilliseconds,
      });
      this.state = nextState;
      this.notify();
      return { status: "applied", kind: "snapshot", appliedEntityUpdateCount: 0 };
    }

    const state = this.state;
    if (state === undefined) {
      throw new Error("cannot apply delta before snapshot");
    }

    // Validate every target before applying any update so rejection is atomic.
    for (const update of telemetryMessage.updates) {
      switch (update.entityType) {
        case "cell":
          if (!state.cellsById.has(update.cellId)) {
            throw new RangeError(`unknown cell ID ${update.cellId}`);
          }
          break;
        case "sensor":
          if (!state.sensorsById.has(update.sensorId)) {
            throw new RangeError(`unknown sensor ID ${update.sensorId}`);
          }
          if (!state.cellsById.has(update.cellId)) {
            throw new RangeError(`unknown cell ID ${update.cellId}`);
          }
          break;
        case "wind":
          break;
      }
    }

    const sequence = this.sequenceTracker.observe(telemetryMessage.sequenceNumber);
    this.timingTracker.observe({
      scheduledDeliveryOffsetMicroseconds: telemetryMessage.scheduledDeliveryOffsetMicroseconds,
      receivedAtMilliseconds,
    });
    const batch = sequence.status === "in-order" && !this.needsSnapshot
      ? this.tickBatchTracker.observe(telemetryMessage)
      : undefined;
    const decision = decideDeltaAdmission(sequence, batch, this.needsSnapshot);
    this.needsSnapshot = decision.needsSnapshot;
    if (!decision.admitted) {
      this.lastRejection = decision.reason;
      this.notify();
      return { status: "rejected", reason: decision.reason };
    }

    this.lastRejection = undefined;
    applyDeltaMessage(state, telemetryMessage);
    this.notify();
    return {
      status: "applied",
      kind: "delta",
      appliedEntityUpdateCount: telemetryMessage.updates.length,
    };
  }

  reset(): void {
    if (this.disposed) return;
    const hadStateOrHealth = this.state !== undefined ||
      this.sequenceTracker.getHealth().observedCount > 0 ||
      this.needsSnapshot;

    this.state = undefined;
    this.clearHealth();
    if (hadStateOrHealth) this.notify();
  }

  dispose(): void {
    if (this.disposed) return;

    this.disposed = true;
    this.state = undefined;
    this.clearHealth();
    this.listeners.clear();
  }

  private clearHealth(): void {
    this.sequenceTracker.reset();
    this.tickBatchTracker.reset();
    this.timingTracker.reset();
    this.needsSnapshot = false;
    this.lastRejection = undefined;
  }

  private notify(): void {
    const listeners = [...this.listeners];
    for (const listener of listeners) {
      listener();
    }
  }
}
