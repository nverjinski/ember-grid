import { describe, expect, it } from "vitest";

import {
  TELEMETRY_PROTOCOL_VERSION,
  type DeltaMessageV1,
  type SnapshotMessageV1,
} from "../telemetry/protocol";
import {
  applyDeltaMessage,
  createClientWorldState,
} from "./clientWorldState";

function createSnapshotMessage(): SnapshotMessageV1 {
  return {
    protocolVersion: TELEMETRY_PROTOCOL_VERSION,
    kind: "snapshot",
    sequenceNumber: 0,
    simulationTick: 4,
    scheduledDeliveryOffsetMicroseconds: 0,
    authoritativeWorldChecksum: "0123456789abcdef",
    snapshot: {
      dimensions: { width: 2, height: 1 },
      fuelBedCodeByCellId: [1, 2],
      cells: [
        {
          cellId: 0,
          surfaceFuelLoadGramsPerSquareMeter: 780,
          fuelMoisturePermille: 120,
          temperatureDeciCelsius: 200,
          smokeDensityIndex: 0,
          fireIntensityIndex: 0,
        },
        {
          cellId: 1,
          surfaceFuelLoadGramsPerSquareMeter: 900,
          fuelMoisturePermille: 140,
          temperatureDeciCelsius: 210,
          smokeDensityIndex: 5,
          fireIntensityIndex: 10,
        },
      ],
      sensors: [
        {
          sensorId: 3,
          cellId: 1,
          kind: "temperature",
          status: "active",
        },
      ],
      wind: {
        direction: "north-west",
        speedCentimetersPerSecond: 430,
      },
    },
  };
}

describe("createClientWorldState", () => {
  it("hydrates metadata and ID-keyed client records from a snapshot", () => {
    const message = createSnapshotMessage();

    const state = createClientWorldState(message);

    expect(state).toEqual({
      dimensions: { width: 2, height: 1 },
      fuelBedCodeByCellId: [1, 2],
      cellsById: new Map(message.snapshot.cells.map((cell) => [cell.cellId, cell])),
      sensorsById: new Map(
        message.snapshot.sensors.map((sensor) => [sensor.sensorId, sensor]),
      ),
      wind: { direction: "north-west", speedCentimetersPerSecond: 430 },
      simulationTick: 4,
      lastAppliedSequenceNumber: 0,
      authoritativeWorldChecksum: "0123456789abcdef",
    });
  });

  it("owns copies of every snapshot container and record", () => {
    const message = createSnapshotMessage();

    const state = createClientWorldState(message);

    expect(state.dimensions).not.toBe(message.snapshot.dimensions);
    expect(state.fuelBedCodeByCellId).not.toBe(
      message.snapshot.fuelBedCodeByCellId,
    );
    expect(state.cellsById.get(0)).not.toBe(message.snapshot.cells[0]);
    expect(state.sensorsById.get(3)).not.toBe(message.snapshot.sensors[0]);
    expect(state.wind).not.toBe(message.snapshot.wind);
  });
});

function createDeltaMessage(
  overrides: Partial<DeltaMessageV1> = {},
): DeltaMessageV1 {
  return {
    protocolVersion: TELEMETRY_PROTOCOL_VERSION,
    kind: "delta",
    sequenceNumber: 1,
    simulationTick: 5,
    scheduledDeliveryOffsetMicroseconds: 100,
    authoritativeWorldChecksum: "fedcba9876543210",
    tickBatchIndex: 0,
    tickBatchCount: 1,
    updates: [],
    ...overrides,
  };
}

describe("applyDeltaMessage", () => {
  it("replaces cell, sensor, and wind records from a final delta batch", () => {
    const state = createClientWorldState(createSnapshotMessage());
    const previousCell = state.cellsById.get(1);
    const previousSensor = state.sensorsById.get(3);
    const previousWind = state.wind;

    applyDeltaMessage(
      state,
      createDeltaMessage({
        updates: [
          {
            entityType: "cell",
            cellId: 1,
            surfaceFuelLoadGramsPerSquareMeter: 875,
            fuelMoisturePermille: 130,
            temperatureDeciCelsius: 240,
            smokeDensityIndex: 20,
            fireIntensityIndex: 80,
          },
          {
            entityType: "sensor",
            sensorId: 3,
            cellId: 1,
            kind: "temperature",
            status: "failed",
          },
          {
            entityType: "wind",
            direction: "south-east",
            speedCentimetersPerSecond: 500,
          },
        ],
      }),
    );

    expect(state.cellsById.get(1)).toEqual({
      cellId: 1,
      surfaceFuelLoadGramsPerSquareMeter: 875,
      fuelMoisturePermille: 130,
      temperatureDeciCelsius: 240,
      smokeDensityIndex: 20,
      fireIntensityIndex: 80,
    });
    expect(state.sensorsById.get(3)).toEqual({
      sensorId: 3,
      cellId: 1,
      kind: "temperature",
      status: "failed",
    });
    expect(state.wind).toEqual({
      direction: "south-east",
      speedCentimetersPerSecond: 500,
    });
    expect(state.cellsById.get(1)).not.toBe(previousCell);
    expect(state.sensorsById.get(3)).not.toBe(previousSensor);
    expect(state.wind).not.toBe(previousWind);
    expect(state.simulationTick).toBe(5);
    expect(state.lastAppliedSequenceNumber).toBe(1);
    expect(state.authoritativeWorldChecksum).toBe("fedcba9876543210");
  });

  it("advances completed-tick metadata only after the final batch", () => {
    const state = createClientWorldState(createSnapshotMessage());

    applyDeltaMessage(
      state,
      createDeltaMessage({
        sequenceNumber: 1,
        tickBatchIndex: 0,
        tickBatchCount: 2,
        updates: [
          {
            entityType: "cell",
            cellId: 0,
            surfaceFuelLoadGramsPerSquareMeter: 700,
            fuelMoisturePermille: 100,
            temperatureDeciCelsius: 250,
            smokeDensityIndex: 30,
            fireIntensityIndex: 90,
          },
        ],
      }),
    );

    expect(state.cellsById.get(0)?.fireIntensityIndex).toBe(90);
    expect(state.lastAppliedSequenceNumber).toBe(1);
    expect(state.simulationTick).toBe(4);
    expect(state.authoritativeWorldChecksum).toBe("0123456789abcdef");

    applyDeltaMessage(
      state,
      createDeltaMessage({
        sequenceNumber: 2,
        tickBatchIndex: 1,
        tickBatchCount: 2,
      }),
    );

    expect(state.lastAppliedSequenceNumber).toBe(2);
    expect(state.simulationTick).toBe(5);
    expect(state.authoritativeWorldChecksum).toBe("fedcba9876543210");
  });
});
