import { describe, expect, it } from "vitest";

import {
  TELEMETRY_PROTOCOL_VERSION,
  type DeltaMessageV1,
  type SnapshotMessageV1,
} from "../telemetry/protocol";
import { serializeDeltaMessageV1 } from "../telemetry/deltaSerialization";
import { serializeSnapshotMessageV1 } from "../telemetry/snapshot";
import { ClientTelemetryStore } from "./clientTelemetryStore";

const SNAPSHOT_MESSAGE: SnapshotMessageV1 = {
  protocolVersion: TELEMETRY_PROTOCOL_VERSION,
  kind: "snapshot",
  sequenceNumber: 0,
  simulationTick: 0,
  scheduledDeliveryOffsetMicroseconds: 0,
  authoritativeWorldChecksum: "0123456789abcdef",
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
    sensors: [
      {
        sensorId: 0,
        cellId: 0,
        kind: "temperature",
        status: "active",
      },
    ],
    wind: { direction: "north", speedCentimetersPerSecond: 300 },
  },
};

const DELTA_MESSAGE: DeltaMessageV1 = {
  protocolVersion: TELEMETRY_PROTOCOL_VERSION,
  kind: "delta",
  sequenceNumber: 1,
  simulationTick: 1,
  scheduledDeliveryOffsetMicroseconds: 100,
  authoritativeWorldChecksum: "fedcba9876543210",
  tickBatchIndex: 0,
  tickBatchCount: 1,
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
};

describe("ClientTelemetryStore ingestion", () => {
  it("starts empty and hydrates client-owned state from a snapshot", () => {
    const store = new ClientTelemetryStore();
    expect(store.getState()).toBeUndefined();

    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));

    expect(store.getState()?.cellsById.get(0)?.fireIntensityIndex).toBe(0);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(0);
  });

  it("applies a delta after snapshot hydration", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));

    store.consume(serializeDeltaMessageV1(DELTA_MESSAGE));

    expect(store.getState()?.cellsById.get(0)?.fireIntensityIndex).toBe(90);
    expect(store.getState()?.simulationTick).toBe(1);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(1);
  });

  it("rejects a delta before the initial snapshot", () => {
    const store = new ClientTelemetryStore();

    expect(() =>
      store.consume(serializeDeltaMessageV1(DELTA_MESSAGE)),
    ).toThrow("cannot apply delta before snapshot");
    expect(store.getState()).toBeUndefined();
  });

  it("rejects incompatible delta targets before applying any updates", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));
    const incompatible: DeltaMessageV1 = {
      ...DELTA_MESSAGE,
      updates: [
        DELTA_MESSAGE.updates[0],
        {
          entityType: "sensor",
          sensorId: 99,
          cellId: 0,
          kind: "temperature",
          status: "failed",
        },
      ],
    };

    expect(() =>
      store.consume(serializeDeltaMessageV1(incompatible)),
    ).toThrow("unknown sensor ID 99");
    expect(store.getState()?.cellsById.get(0)?.fireIntensityIndex).toBe(0);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(0);
  });

  it("rejects malformed JSON without replacing current state", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));
    const stateBeforeFailure = store.getState();

    expect(() => store.consume("not json")).toThrow();
    expect(store.getState()).toBe(stateBeforeFailure);
  });
});

describe("ClientTelemetryStore subscriptions and lifecycle", () => {
  it("notifies subscribers after each successful message", () => {
    const store = new ClientTelemetryStore();
    const observedSequences: Array<number | undefined> = [];
    store.subscribe(() =>
      observedSequences.push(store.getState()?.lastAppliedSequenceNumber),
    );

    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));
    store.consume(serializeDeltaMessageV1(DELTA_MESSAGE));

    expect(observedSequences).toEqual([0, 1]);
  });

  it("does not notify when ingestion fails", () => {
    const store = new ClientTelemetryStore();
    let notificationCount = 0;
    store.subscribe(() => {
      notificationCount += 1;
    });

    expect(() => store.consume("not json")).toThrow();

    expect(notificationCount).toBe(0);
  });

  it("uses idempotent unsubscribe and a stable notification snapshot", () => {
    const store = new ClientTelemetryStore();
    const calls: string[] = [];
    let unsubscribeSecond: () => void = () => undefined;

    store.subscribe(() => {
      calls.push("first");
      unsubscribeSecond();
    });
    unsubscribeSecond = store.subscribe(() => calls.push("second"));

    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));
    unsubscribeSecond();
    store.consume(serializeDeltaMessageV1(DELTA_MESSAGE));

    expect(calls).toEqual(["first", "second", "first"]);
  });

  it("resets observable state only when state exists", () => {
    const store = new ClientTelemetryStore();
    const observedStates: Array<"present" | "empty"> = [];
    store.subscribe(() =>
      observedStates.push(store.getState() === undefined ? "empty" : "present"),
    );

    store.reset();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));
    store.reset();
    store.reset();

    expect(observedStates).toEqual(["present", "empty"]);
    expect(store.getState()).toBeUndefined();
  });

  it("disposes idempotently and ignores all later work", () => {
    const store = new ClientTelemetryStore();
    let notificationCount = 0;
    store.subscribe(() => {
      notificationCount += 1;
    });
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));

    store.dispose();
    store.dispose();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));
    store.reset();
    const unsubscribe = store.subscribe(() => {
      notificationCount += 1;
    });
    unsubscribe();

    expect(store.getState()).toBeUndefined();
    expect(notificationCount).toBe(1);
  });
});
