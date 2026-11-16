import { describe, expect, it } from "vitest";

import { decodeTelemetryMessageV1 } from "./decoding";
import {
  TELEMETRY_PROTOCOL_VERSION,
  type DeltaMessageV1,
  type SnapshotMessageV1,
} from "./protocol";

const HEADER = {
  protocolVersion: TELEMETRY_PROTOCOL_VERSION,
  sequenceNumber: 0,
  simulationTick: 0,
  scheduledDeliveryOffsetMicroseconds: 0,
  authoritativeWorldChecksum: "0123456789abcdef",
} as const;

const SNAPSHOT_MESSAGE: SnapshotMessageV1 = {
  ...HEADER,
  kind: "snapshot",
  snapshot: {
    dimensions: { width: 1, height: 1 },
    fuelBedCodeByCellId: [1],
    cells: [
      {
        cellId: 0,
        surfaceFuelLoadGramsPerSquareMeter: 780,
        fuelMoisturePermille: 120,
        temperatureDeciCelsius: 200,
        smokeDensityIndex: 0,
        fireIntensityIndex: 0,
      },
    ],
    sensors: [],
    wind: { direction: "north", speedCentimetersPerSecond: 300 },
  },
};

const DELTA_MESSAGE: DeltaMessageV1 = {
  ...HEADER,
  kind: "delta",
  sequenceNumber: 1,
  simulationTick: 1,
  tickBatchIndex: 0,
  tickBatchCount: 1,
  updates: [],
};

const DELTA_MESSAGE_WITH_UPDATES: DeltaMessageV1 = {
  ...DELTA_MESSAGE,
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
    {
      entityType: "sensor",
      sensorId: 0,
      cellId: 0,
      kind: "temperature",
      status: "failed",
    },
    {
      entityType: "wind",
      direction: "south-east",
      speedCentimetersPerSecond: 500,
    },
  ],
};

describe("decodeTelemetryMessageV1 common envelope", () => {
  it("parses recognized snapshot and delta messages", () => {
    expect(decodeTelemetryMessageV1(JSON.stringify(SNAPSHOT_MESSAGE))).toEqual(
      SNAPSHOT_MESSAGE,
    );
    expect(decodeTelemetryMessageV1(JSON.stringify(DELTA_MESSAGE))).toEqual(
      DELTA_MESSAGE,
    );
  });

  it("rejects invalid JSON and non-object roots", () => {
    expect(() => decodeTelemetryMessageV1("not json")).toThrow();
    expect(() => decodeTelemetryMessageV1("null")).toThrow();
    expect(() => decodeTelemetryMessageV1("[]")).toThrow();
  });

  it("rejects unsupported versions and message kinds", () => {
    expect(() =>
      decodeTelemetryMessageV1(
        JSON.stringify({ ...DELTA_MESSAGE, protocolVersion: 2 }),
      ),
    ).toThrow();
    expect(() =>
      decodeTelemetryMessageV1(
        JSON.stringify({ ...DELTA_MESSAGE, kind: "replacement" }),
      ),
    ).toThrow();
  });

  it("rejects invalid common metadata", () => {
    const invalidMessages = [
      { ...DELTA_MESSAGE, sequenceNumber: -1 },
      { ...DELTA_MESSAGE, simulationTick: 1.5 },
      { ...DELTA_MESSAGE, scheduledDeliveryOffsetMicroseconds: -1 },
      { ...DELTA_MESSAGE, authoritativeWorldChecksum: 42 },
    ];

    for (const message of invalidMessages) {
      expect(() =>
        decodeTelemetryMessageV1(JSON.stringify(message)),
      ).toThrow();
    }
  });
});

function expectSnapshotPayloadRejected(snapshot: unknown): void {
  expect(() =>
    decodeTelemetryMessageV1(
      JSON.stringify({
        ...SNAPSHOT_MESSAGE,
        snapshot,
      }),
    ),
  ).toThrow("invalid snapshot payload");
}

describe("decodeTelemetryMessageV1 snapshot payload", () => {
  it("rejects missing, invalid, and inconsistent snapshot containers", () => {
    expectSnapshotPayloadRejected(undefined);
    expectSnapshotPayloadRejected([]);
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      dimensions: { width: 0, height: 1 },
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      dimensions: { width: Number.MAX_SAFE_INTEGER, height: 2 },
    });
  });

  it("rejects invalid terrain and cell records", () => {
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      fuelBedCodeByCellId: [],
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      fuelBedCodeByCellId: [99],
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      cells: [],
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      cells: [{ ...SNAPSHOT_MESSAGE.snapshot.cells[0], cellId: 1 }],
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      cells: [
        {
          ...SNAPSHOT_MESSAGE.snapshot.cells[0],
          temperatureDeciCelsius: "hot",
        },
      ],
    });
  });

  it("rejects invalid sensors and wind", () => {
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      sensors: [
        {
          sensorId: 0,
          cellId: 2,
          kind: "temperature",
          status: "active",
        },
      ],
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      sensors: [
        {
          sensorId: 0,
          cellId: 0,
          kind: "rain",
          status: "active",
        },
      ],
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      wind: { direction: "up", speedCentimetersPerSecond: 300 },
    });
    expectSnapshotPayloadRejected({
      ...SNAPSHOT_MESSAGE.snapshot,
      wind: { direction: "north", speedCentimetersPerSecond: -1 },
    });
  });
});

function expectDeltaPayloadRejected(
  overrides: Record<string, unknown>,
): void {
  expect(() =>
    decodeTelemetryMessageV1(
      JSON.stringify({
        ...DELTA_MESSAGE,
        ...overrides,
      }),
    ),
  ).toThrow("invalid delta payload");
}

describe("decodeTelemetryMessageV1 delta payload", () => {
  it("accepts complete cell, sensor, and wind updates", () => {
    expect(
      decodeTelemetryMessageV1(JSON.stringify(DELTA_MESSAGE_WITH_UPDATES)),
    ).toEqual(DELTA_MESSAGE_WITH_UPDATES);
  });

  it("rejects invalid batch metadata and update containers", () => {
    expectDeltaPayloadRejected({ tickBatchCount: 0 });
    expectDeltaPayloadRejected({ tickBatchIndex: 1, tickBatchCount: 1 });
    expectDeltaPayloadRejected({ updates: null });
    expectDeltaPayloadRejected({ updates: [null] });
  });

  it("rejects unknown and malformed entity updates", () => {
    expectDeltaPayloadRejected({
      updates: [{ entityType: "ember", cellId: 0 }],
    });
    expectDeltaPayloadRejected({
      updates: [
        {
          ...DELTA_MESSAGE_WITH_UPDATES.updates[0],
          fireIntensityIndex: 1_001,
        },
      ],
    });
    expectDeltaPayloadRejected({
      updates: [
        {
          ...DELTA_MESSAGE_WITH_UPDATES.updates[1],
          status: "offline",
        },
      ],
    });
    expectDeltaPayloadRejected({
      updates: [
        {
          ...DELTA_MESSAGE_WITH_UPDATES.updates[2],
          direction: "up",
        },
      ],
    });
  });

  it("rejects duplicate entity targets within one message", () => {
    const [cell, sensor, wind] = DELTA_MESSAGE_WITH_UPDATES.updates;

    expectDeltaPayloadRejected({ updates: [cell, cell] });
    expectDeltaPayloadRejected({ updates: [sensor, sensor] });
    expectDeltaPayloadRejected({ updates: [wind, wind] });
  });
});
