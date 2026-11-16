import { decodeTelemetryMessageV1 } from "../telemetry/decoding";
import {
  createClientWorldState,
  applyDeltaMessage,
  type ClientWorldState,
} from "./clientWorldState";

/** Owns the client-side world reconstructed exclusively from telemetry. */
export class ClientTelemetryStore {
  private state: ClientWorldState | undefined;

  getState(): ClientWorldState | undefined {
    return this.state;
  }

  /** Decodes and immediately applies one delivered telemetry JSON string. */
  consume(json: string): void {
    const telemetryMessage = decodeTelemetryMessageV1(json);

    if (telemetryMessage.kind === "snapshot") {
      this.state = createClientWorldState(telemetryMessage);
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
  }
}
