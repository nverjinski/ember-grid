import { describe, expect, it } from "vitest";

import { TelemetryReceiveTimingTracker } from "./telemetryReceiveTimingTracker";

function sample(
  scheduledDeliveryOffsetMicroseconds: number,
  receivedAtMilliseconds: number,
) {
  return {
    scheduledDeliveryOffsetMicroseconds,
    receivedAtMilliseconds,
  };
}

describe("TelemetryReceiveTimingTracker", () => {
  it("uses the first received message as the timing origin", () => {
    const tracker = new TelemetryReceiveTimingTracker();

    expect(tracker.observe(sample(2_000, 100))).toEqual({
      ...sample(2_000, 100),
      expectedReceivedAtMilliseconds: 100,
      scheduleDeviationMicroseconds: 0,
      latenessMicroseconds: 0,
    });
  });

  it("measures positive lateness from logical and received elapsed time", () => {
    const tracker = new TelemetryReceiveTimingTracker();
    tracker.observe(sample(2_000, 100));

    expect(tracker.observe(sample(7_000, 106.25))).toEqual({
      ...sample(7_000, 106.25),
      expectedReceivedAtMilliseconds: 105,
      scheduleDeviationMicroseconds: 1_250,
      latenessMicroseconds: 1_250,
    });
  });

  it("preserves negative deviation without treating it as lateness", () => {
    const tracker = new TelemetryReceiveTimingTracker();
    tracker.observe(sample(0, 50));

    expect(tracker.observe(sample(10_000, 59))).toMatchObject({
      expectedReceivedAtMilliseconds: 60,
      scheduleDeviationMicroseconds: -1_000,
      latenessMicroseconds: 0,
    });
  });

  it("retains cumulative receive-timing health", () => {
    const tracker = new TelemetryReceiveTimingTracker();
    tracker.observe(sample(0, 100));
    tracker.observe(sample(1_000, 102));
    tracker.observe(sample(2_000, 105));

    expect(tracker.getHealth()).toEqual({
      observedCount: 3,
      lateMessageCount: 2,
      latestLatenessMicroseconds: 3_000,
      totalLatenessMicroseconds: 4_000,
      averageLatenessMicroseconds: 4_000 / 3,
      maximumLatenessMicroseconds: 3_000,
    });
  });

  it("starts a new timing segment without discarding earlier health", () => {
    const tracker = new TelemetryReceiveTimingTracker();
    tracker.observe(sample(0, 100));
    tracker.beginSegment();

    expect(tracker.observe(sample(50_000, 500))).toMatchObject({
      scheduleDeviationMicroseconds: 0,
      latenessMicroseconds: 0,
    });
    expect(tracker.getHealth().observedCount).toBe(2);
  });

  it("rejects invalid samples without changing health", () => {
    const tracker = new TelemetryReceiveTimingTracker();

    expect(() => tracker.observe(sample(-1, 10))).toThrow();
    expect(() => tracker.observe(sample(0, Number.NaN))).toThrow();
    expect(tracker.getHealth().observedCount).toBe(0);
  });

  it("resets the timing origin and all counters", () => {
    const tracker = new TelemetryReceiveTimingTracker();
    tracker.observe(sample(0, 100));
    tracker.observe(sample(1_000, 103));

    tracker.reset();

    expect(tracker.getHealth()).toEqual({
      observedCount: 0,
      lateMessageCount: 0,
      latestLatenessMicroseconds: 0,
      totalLatenessMicroseconds: 0,
      averageLatenessMicroseconds: 0,
      maximumLatenessMicroseconds: 0,
    });
    expect(tracker.observe(sample(50_000, 500))).toMatchObject({
      scheduleDeviationMicroseconds: 0,
      latenessMicroseconds: 0,
    });
  });
});
