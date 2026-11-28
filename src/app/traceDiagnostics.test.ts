import { describe, expect, it } from "vitest";

import type { TraceEntry } from "../telemetry/trace";
import { summarizeTrace } from "./traceDiagnostics";

function entry(kind: "snapshot" | "delta", updateCount = 0): TraceEntry {
  return {
    scheduledOffsetMicroseconds: 0,
    json: JSON.stringify({
      kind,
      ...(kind === "delta" ? { updates: Array.from({ length: updateCount }, (_, id) => ({ id })) } : {}),
    }),
  };
}

describe("summarizeTrace", () => {
  it("separates messages from updates, including an empty delta batch", () => {
    const entries = [entry("snapshot"), entry("delta", 3), entry("delta", 0)] as const;

    expect(summarizeTrace(entries, 1_000)).toEqual({
      generatedMessageCount: 3,
      deltaMessageCount: 2,
      entityUpdateCount: 3,
      intendedMessagesPerSecond: 1_000,
      nominalEntityUpdatesPerSecond: 1_500,
    });
  });

  it("reports zero update rate for an initial-snapshot-only trace", () => {
    expect(summarizeTrace([entry("snapshot")], 3_000)).toMatchObject({
      generatedMessageCount: 1,
      deltaMessageCount: 0,
      entityUpdateCount: 0,
      nominalEntityUpdatesPerSecond: 0,
    });
  });

  it("does not alter the source trace", () => {
    const entries = Object.freeze([entry("snapshot"), entry("delta", 1)]);
    const originalJson = entries.map(({ json }) => json);

    summarizeTrace(entries, 5_000);

    expect(entries.map(({ json }) => json)).toEqual(originalJson);
  });
});
