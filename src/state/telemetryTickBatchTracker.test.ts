import { describe, expect, it } from "vitest";

import { TelemetryTickBatchTracker } from "./telemetryTickBatchTracker";

function batch(
  simulationTick: number,
  tickBatchIndex: number,
  tickBatchCount: number,
) {
  return { simulationTick, tickBatchIndex, tickBatchCount };
}

describe("TelemetryTickBatchTracker", () => {
  it("tracks a clean multi-batch tick through completion", () => {
    const tracker = new TelemetryTickBatchTracker();

    expect(tracker.observe(batch(12, 0, 3))).toEqual({
      ...batch(12, 0, 3),
      status: "in-order",
      expectedBatchIndex: 0,
      tickComplete: false,
    });
    expect(tracker.observe(batch(12, 1, 3)).status).toBe("in-order");
    expect(tracker.observe(batch(12, 2, 3))).toEqual({
      ...batch(12, 2, 3),
      status: "tick-complete",
      expectedBatchIndex: 2,
      tickComplete: true,
    });

    expect(tracker.getHealth()).toEqual({
      openTick: undefined,
      lastCompletedTick: 12,
      observedBatchCount: 3,
      completedTickCount: 1,
      incompleteTickCount: 0,
      unexpectedBatchIndexCount: 0,
      batchCountMismatchCount: 0,
      staleTickCount: 0,
    });
  });

  it("does not advance an open tick for an unexpected index or count", () => {
    const tracker = new TelemetryTickBatchTracker();
    tracker.observe(batch(20, 0, 3));

    expect(tracker.observe(batch(20, 2, 3))).toMatchObject({
      status: "unexpected-index",
      expectedBatchIndex: 1,
      tickComplete: false,
    });
    expect(tracker.observe(batch(20, 1, 4))).toMatchObject({
      status: "batch-count-mismatch",
      expectedBatchIndex: 1,
      tickComplete: false,
    });
    expect(tracker.getHealth().openTick).toEqual({
      simulationTick: 20,
      nextExpectedBatchIndex: 1,
      tickBatchCount: 3,
    });
  });

  it("abandons an incomplete tick and starts a newer tick", () => {
    const tracker = new TelemetryTickBatchTracker();
    tracker.observe(batch(30, 0, 2));

    expect(tracker.observe(batch(31, 0, 1))).toEqual({
      ...batch(31, 0, 1),
      status: "incomplete-previous-tick",
      expectedBatchIndex: 0,
      tickComplete: true,
    });
    expect(tracker.getHealth()).toMatchObject({
      openTick: undefined,
      lastCompletedTick: 31,
      observedBatchCount: 2,
      completedTickCount: 1,
      incompleteTickCount: 1,
    });
  });

  it("classifies batches from older or completed ticks as stale", () => {
    const tracker = new TelemetryTickBatchTracker();
    tracker.observe(batch(40, 0, 1));

    expect(tracker.observe(batch(40, 0, 1)).status).toBe("stale-tick");
    expect(tracker.observe(batch(39, 0, 1)).status).toBe("stale-tick");
    expect(tracker.getHealth().staleTickCount).toBe(2);
  });

  it("rejects invalid batch metadata without changing health", () => {
    const tracker = new TelemetryTickBatchTracker();

    expect(() => tracker.observe(batch(-1, 0, 1))).toThrow();
    expect(() => tracker.observe(batch(1, 1, 1))).toThrow();
    expect(() => tracker.observe(batch(1, 0, 0))).toThrow();
    expect(tracker.getHealth().observedBatchCount).toBe(0);
  });

  it("resets all tick progress and counters", () => {
    const tracker = new TelemetryTickBatchTracker();
    tracker.observe(batch(50, 0, 2));

    tracker.reset();

    expect(tracker.getHealth()).toEqual({
      openTick: undefined,
      lastCompletedTick: undefined,
      observedBatchCount: 0,
      completedTickCount: 0,
      incompleteTickCount: 0,
      unexpectedBatchIndexCount: 0,
      batchCountMismatchCount: 0,
      staleTickCount: 0,
    });
  });
});
