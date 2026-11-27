import { describe, expect, it } from "vitest";

import { decideDeltaAdmission } from "./telemetryAdmission";
import type { TelemetrySequenceObservation } from "./telemetrySequenceTracker";
import type { TelemetryTickBatchObservation } from "./telemetryTickBatchTracker";

function sequence(
  status: TelemetrySequenceObservation["status"],
): TelemetrySequenceObservation {
  return {
    status,
    sequenceNumber: 2,
    expectedSequenceNumber: 2,
    missingCount: status === "gap" ? 1 : 0,
  };
}

function batch(
  status: TelemetryTickBatchObservation["status"],
): TelemetryTickBatchObservation {
  return {
    status,
    simulationTick: 1,
    tickBatchIndex: 0,
    tickBatchCount: 1,
    expectedBatchIndex: 0,
    tickComplete: status === "tick-complete",
  };
}

describe("delta admission policy", () => {
  it("admits clean intermediate and final batches", () => {
    expect(decideDeltaAdmission(sequence("in-order"), batch("in-order"), false))
      .toEqual({ admitted: true, needsSnapshot: false });
    expect(decideDeltaAdmission(sequence("in-order"), batch("tick-complete"), false))
      .toEqual({ admitted: true, needsSnapshot: false });
  });

  it("requires a snapshot after a missing sequence or a batch anomaly", () => {
    expect(decideDeltaAdmission(sequence("gap"), undefined, false)).toEqual({
      admitted: false,
      needsSnapshot: true,
      reason: "sequence-gap",
    });
    expect(decideDeltaAdmission(sequence("in-order"), batch("unexpected-index"), false))
      .toEqual({ admitted: false, needsSnapshot: true, reason: "batch-anomaly" });
    expect(decideDeltaAdmission(sequence("in-order"), batch("incomplete-previous-tick"), false))
      .toEqual({ admitted: false, needsSnapshot: true, reason: "batch-anomaly" });
  });

  it("discards duplicates and late arrivals without advancing state", () => {
    expect(decideDeltaAdmission(sequence("duplicate"), undefined, false)).toEqual({
      admitted: false,
      needsSnapshot: false,
      reason: "duplicate",
    });
    expect(decideDeltaAdmission(sequence("out-of-order"), undefined, false)).toEqual({
      admitted: false,
      needsSnapshot: false,
      reason: "out-of-order",
    });
  });

  it("keeps rejecting deltas until a new snapshot reinitializes the store", () => {
    expect(decideDeltaAdmission(sequence("in-order"), undefined, true)).toEqual({
      admitted: false,
      needsSnapshot: true,
      reason: "awaiting-snapshot",
    });
    expect(decideDeltaAdmission(sequence("duplicate"), undefined, true)).toEqual({
      admitted: false,
      needsSnapshot: true,
      reason: "duplicate",
    });
  });

  it("requires a batch observation for an otherwise admissible delta", () => {
    expect(() => decideDeltaAdmission(sequence("in-order"), undefined, false))
      .toThrow("batch is missing");
  });
});
