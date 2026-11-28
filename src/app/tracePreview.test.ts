import { describe, expect, it } from "vitest";

import { DEFAULT_TRACE_CONTROLS } from "./traceControls";
import { createTracePreview } from "./tracePreview";

describe("createTracePreview", () => {
  it("returns a finite snapshot-first trace and a consistent summary", () => {
    const preview = createTracePreview(DEFAULT_TRACE_CONTROLS);

    expect(preview.entries.length).toBeGreaterThan(1);
    expect(JSON.parse(preview.entries[0].json)).toMatchObject({
      kind: "snapshot",
      sequenceNumber: 0,
    });
    expect(preview.diagnostics.generatedMessageCount).toBe(preview.entries.length);
    expect(preview.diagnostics.deltaMessageCount).toBe(preview.entries.length - 1);
    const lastEntry = preview.entries.at(-1);
    if (lastEntry === undefined) throw new Error("trace is empty");
    expect(preview.scheduledDurationSeconds).toBe(
      lastEntry.scheduledOffsetMicroseconds / 1_000_000,
    );
  });

  it("produces the same trace and summary for the same controls", () => {
    const controls = { ...DEFAULT_TRACE_CONTROLS, seed: 99 };
    expect(createTracePreview(controls)).toEqual(createTracePreview(controls));
  });

  it("reports invalid control values instead of silently changing them", () => {
    expect(() => createTracePreview({ ...DEFAULT_TRACE_CONTROLS, seed: -1 }))
      .toThrow("seed");
  });
});
