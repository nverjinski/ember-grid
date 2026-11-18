import { describe, expect, it } from "vitest";

import { TelemetrySequenceTracker } from "./telemetrySequenceTracker";

describe("TelemetrySequenceTracker", () => {
  it("accepts a clean contiguous sequence", () => {
    const tracker = new TelemetrySequenceTracker();

    expect(tracker.observe(0)).toEqual({
      status: "in-order",
      sequenceNumber: 0,
      expectedSequenceNumber: 0,
      missingCount: 0,
    });
    expect(tracker.observe(1).status).toBe("in-order");
    expect(tracker.observe(2).status).toBe("in-order");

    expect(tracker.getHealth()).toEqual({
      nextExpectedSequenceNumber: 3,
      observedCount: 3,
      inOrderCount: 3,
      gapCount: 0,
      missingSequenceCount: 0,
      duplicateCount: 0,
      outOfOrderCount: 0,
    });
  });

  it("distinguishes a gap, a late arrival, and a duplicate", () => {
    const tracker = new TelemetrySequenceTracker();
    tracker.observe(0);

    expect(tracker.observe(3)).toEqual({
      status: "gap",
      sequenceNumber: 3,
      expectedSequenceNumber: 1,
      missingCount: 2,
    });
    expect(tracker.observe(1)).toEqual({
      status: "out-of-order",
      sequenceNumber: 1,
      expectedSequenceNumber: 4,
      missingCount: 0,
    });
    expect(tracker.observe(3)).toEqual({
      status: "duplicate",
      sequenceNumber: 3,
      expectedSequenceNumber: 4,
      missingCount: 0,
    });

    expect(tracker.getHealth()).toEqual({
      nextExpectedSequenceNumber: 4,
      observedCount: 4,
      inOrderCount: 1,
      gapCount: 1,
      missingSequenceCount: 2,
      duplicateCount: 1,
      outOfOrderCount: 1,
    });
  });

  it("rejects invalid sequence numbers without changing health", () => {
    const tracker = new TelemetrySequenceTracker();

    expect(() => tracker.observe(-1)).toThrow();
    expect(() => tracker.observe(1.5)).toThrow();
    expect(tracker.getHealth().observedCount).toBe(0);
  });

  it("resets all tracking for a new replay", () => {
    const tracker = new TelemetrySequenceTracker();
    tracker.observe(0);
    tracker.observe(2);

    tracker.reset();

    expect(tracker.getHealth()).toEqual({
      nextExpectedSequenceNumber: 0,
      observedCount: 0,
      inOrderCount: 0,
      gapCount: 0,
      missingSequenceCount: 0,
      duplicateCount: 0,
      outOfOrderCount: 0,
    });
    expect(tracker.observe(0).status).toBe("in-order");
  });
});
