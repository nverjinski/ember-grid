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

    const result = store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));

    expect(result).toEqual({ status: "applied", kind: "snapshot", appliedEntityUpdateCount: 0 });
    expect(store.getState()?.cellsById.get(0)?.fireIntensityIndex).toBe(0);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(0);
  });

  it("applies a delta after snapshot hydration", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE));

    const result = store.consume(serializeDeltaMessageV1(DELTA_MESSAGE));

    expect(result).toEqual({ status: "applied", kind: "delta", appliedEntityUpdateCount: 1 });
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

describe("ClientTelemetryStore stream health", () => {
  it("records timing and sequence health for clean delivery", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 100);
    store.consume(serializeDeltaMessageV1(DELTA_MESSAGE), 101.1);

    expect(store.getHealth()).toMatchObject({
      sequence: { observedCount: 2, nextExpectedSequenceNumber: 2 },
      tickBatch: { observedBatchCount: 1, completedTickCount: 1 },
      receiveTiming: {
        observedCount: 2,
        latestLatenessMicroseconds: 1_000,
      },
      needsSnapshot: false,
      lastRejection: undefined,
    });
  });

  it("reports a gap and blocks later deltas until a fresh snapshot", () => {
    const store = new ClientTelemetryStore();
    const observations: Array<{ sequence: number | undefined; needsSnapshot: boolean }> = [];
    store.subscribe(() => observations.push({
      sequence: store.getState()?.lastAppliedSequenceNumber,
      needsSnapshot: store.getHealth().needsSnapshot,
    }));
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 100);

    store.consume(serializeDeltaMessageV1({ ...DELTA_MESSAGE, sequenceNumber: 2 }), 101);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(0);
    expect(store.getHealth()).toMatchObject({
      needsSnapshot: true,
      lastRejection: "sequence-gap",
      sequence: { gapCount: 1, missingSequenceCount: 1 },
    });

    store.consume(serializeDeltaMessageV1({ ...DELTA_MESSAGE, sequenceNumber: 3 }), 102);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(0);
    expect(store.getHealth().lastRejection).toBe("awaiting-snapshot");
    expect(observations).toEqual([
      { sequence: 0, needsSnapshot: false },
      { sequence: 0, needsSnapshot: true },
      { sequence: 0, needsSnapshot: true },
    ]);

    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 200);
    store.consume(serializeDeltaMessageV1(DELTA_MESSAGE), 201);
    expect(store.getHealth().needsSnapshot).toBe(false);
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(1);
  });

  it("discards a duplicate and resets world and health together", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 100);
    store.consume(serializeDeltaMessageV1(DELTA_MESSAGE), 101);
    const world = store.getState();

    const result = store.consume(serializeDeltaMessageV1(DELTA_MESSAGE), 102);
    expect(result).toEqual({ status: "rejected", reason: "duplicate" });
    expect(store.getState()).toBe(world);
    expect(store.getHealth()).toMatchObject({
      sequence: { duplicateCount: 1 },
      lastRejection: "duplicate",
      needsSnapshot: false,
    });

    store.reset();
    expect(store.getState()).toBeUndefined();
    expect(store.getHealth()).toMatchObject({
      sequence: { observedCount: 0 },
      tickBatch: { observedBatchCount: 0 },
      receiveTiming: { observedCount: 0 },
      needsSnapshot: false,
      lastRejection: undefined,
    });
  });

  it("reports an accepted empty delta as a message with zero entity updates", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 100);

    const result = store.consume(serializeDeltaMessageV1({
      ...DELTA_MESSAGE,
      updates: [],
    }), 101);

    expect(result).toEqual({ status: "applied", kind: "delta", appliedEntityUpdateCount: 0 });
    expect(store.getState()?.lastAppliedSequenceNumber).toBe(1);
  });

  it("blocks an unexpected tick batch before it mutates the world", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 100);
    store.consume(serializeDeltaMessageV1({
      ...DELTA_MESSAGE,
      tickBatchCount: 2,
      tickBatchIndex: 1,
    }), 101);

    expect(store.getState()?.lastAppliedSequenceNumber).toBe(0);
    expect(store.getHealth()).toMatchObject({
      needsSnapshot: true,
      lastRejection: "batch-anomaly",
      tickBatch: { unexpectedBatchIndexCount: 1 },
    });
  });

  it("leaves health and world unchanged for invalid input", () => {
    const store = new ClientTelemetryStore();
    store.consume(serializeSnapshotMessageV1(SNAPSHOT_MESSAGE), 100);
    const world = store.getState();
    const health = store.getHealth();

    expect(() => store.consume("not json", 101)).toThrow();
    expect(() => store.consume(serializeDeltaMessageV1(DELTA_MESSAGE), -1)).toThrow();
    expect(() => store.consume(serializeDeltaMessageV1({
      ...DELTA_MESSAGE,
      updates: [{
        entityType: "cell",
        cellId: 99,
        surfaceFuelLoadGramsPerSquareMeter: 700,
        fuelMoisturePermille: 100,
        temperatureDeciCelsius: 250,
        smokeDensityIndex: 30,
        fireIntensityIndex: 90,
      }],
    }), 101)).toThrow();

    expect(store.getState()).toBe(world);
    expect(store.getHealth()).toEqual(health);
  });
});
