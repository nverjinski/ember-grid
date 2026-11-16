import { decodeTelemetryMessageV1 } from "../telemetry/decoding";
import {
  createClientWorldState,
  applyDeltaMessage,
  type ClientWorldState,
} from "./clientWorldState";

export type ClientTelemetryStoreListener = () => void;

/** Owns the client-side world reconstructed exclusively from telemetry. */
export class ClientTelemetryStore {
  private state: ClientWorldState | undefined;
  private readonly listeners = new Set<ClientTelemetryStoreListener>();
  private disposed = false;

  getState(): ClientWorldState | undefined {
    return this.state;
  }

  subscribe(listener: ClientTelemetryStoreListener): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Decodes and immediately applies one delivered telemetry JSON string. */
  consume(json: string): void {
    if (this.disposed) return;

    const telemetryMessage = decodeTelemetryMessageV1(json);

    if (telemetryMessage.kind === "snapshot") {
      this.state = createClientWorldState(telemetryMessage);
      this.notify();
      return;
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

    applyDeltaMessage(state, telemetryMessage);
    this.notify();
  }

  reset(): void {
    if (this.disposed || !this.state) return;

    this.state = undefined;
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;

    this.disposed = true;
    this.state = undefined;
    this.listeners.clear();
  }

  private notify(): void {
    const listeners = [...this.listeners];
    for (const listener of listeners) {
      listener();
    }
  }
}
