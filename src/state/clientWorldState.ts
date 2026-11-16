import type { GridDimensions } from "../simulation/types";
import type {
  CellStateV1,
  SensorStateV1,
  DeltaMessageV1,
  SnapshotMessageV1,
  WindStateV1,
} from "../telemetry/protocol";

/**
 * Mutable client-owned baseline state. Maps make stable-ID replacement obvious;
 * a later phase will preserve this representation while comparing typed arrays.
 */
export interface ClientWorldState {
  readonly dimensions: GridDimensions;
  readonly fuelBedCodeByCellId: readonly number[];
  readonly cellsById: Map<number, CellStateV1>;
  readonly sensorsById: Map<number, SensorStateV1>;
  wind: WindStateV1;
  simulationTick: number;
  lastAppliedSequenceNumber: number;
  authoritativeWorldChecksum: string;
}

/** Creates detached client state without retaining protocol snapshot objects. */
export function createClientWorldState(
  message: SnapshotMessageV1,
): ClientWorldState {
  return {
    dimensions: { ...message.snapshot.dimensions },
    fuelBedCodeByCellId: [...message.snapshot.fuelBedCodeByCellId],
    cellsById: message.snapshot.cells.reduce(
      (map: Map<number, CellStateV1>, cell) => {
        map.set(cell.cellId, { ...cell });
        return map;
      },
      new Map<number, CellStateV1>(),
    ),
    sensorsById: message.snapshot.sensors.reduce(
      (map: Map<number, SensorStateV1>, sensor) => {
        map.set(sensor.sensorId, { ...sensor });
        return map;
      },
      new Map<number, SensorStateV1>(),
    ),
    wind: { ...message.snapshot.wind },
    simulationTick: message.simulationTick,
    lastAppliedSequenceNumber: message.sequenceNumber,
    authoritativeWorldChecksum: message.authoritativeWorldChecksum,
  };
}

/** Applies one already-accepted delta batch to mutable client-owned state. */
export function applyDeltaMessage(
  state: ClientWorldState,
  message: DeltaMessageV1,
): void {
  const { updates } = message;
  updates.forEach((update) => {
    if (update.entityType === "cell") {
      const { entityType, ...cellState } = update;
      void entityType;
      state.cellsById.set(update.cellId, cellState);
    } else if (update.entityType === "sensor") {
      const { entityType, ...sensorState } = update;
      void entityType;
      state.sensorsById.set(update.sensorId, sensorState);
    } else if (update.entityType === "wind") {
      const { entityType, ...windState } = update;
      void entityType;
      state.wind = windState;
    }
  });

  state.lastAppliedSequenceNumber = message.sequenceNumber;

  if (message.tickBatchIndex === message.tickBatchCount - 1) {
    state.simulationTick = message.simulationTick;
    state.authoritativeWorldChecksum = message.authoritativeWorldChecksum;
  }
}
