import { describe, expect, it } from "vitest";

import {
  createTraceConfigFromControls,
  DEFAULT_TRACE_CONTROLS,
  MAX_CONTROL_MESSAGE_RATE,
  MAX_CONTROL_UPDATES_PER_MESSAGE,
} from "./traceControls";

describe("trace controls", () => {
  it("creates one bounded wind-shift scenario configuration", () => {
    const config = createTraceConfigFromControls(DEFAULT_TRACE_CONTROLS);

    expect(config).toMatchObject({
      initialization: { width: 32, height: 20, seed: 42, sensorCount: 16 },
      tickCount: 130,
      messagesPerSecond: 3_000,
      updatesPerMessage: 8,
    });
    expect(config.events?.some((event) => event.tick === 120)).toBe(true);
  });

  it("passes each chosen control through without mutating the defaults", () => {
    expect(createTraceConfigFromControls({
      seed: 99,
      messagesPerSecond: MAX_CONTROL_MESSAGE_RATE,
      updatesPerMessage: MAX_CONTROL_UPDATES_PER_MESSAGE,
    })).toMatchObject({
      initialization: { seed: 99 },
      messagesPerSecond: MAX_CONTROL_MESSAGE_RATE,
      updatesPerMessage: MAX_CONTROL_UPDATES_PER_MESSAGE,
    });
    expect(DEFAULT_TRACE_CONTROLS.seed).toBe(42);
  });

  it.each([
    [{ ...DEFAULT_TRACE_CONTROLS, seed: -1 }, "seed"],
    [{ ...DEFAULT_TRACE_CONTROLS, seed: 2 ** 32 }, "seed"],
    [{ ...DEFAULT_TRACE_CONTROLS, messagesPerSecond: 0 }, "messagesPerSecond"],
    [{ ...DEFAULT_TRACE_CONTROLS, messagesPerSecond: 1.5 }, "messagesPerSecond"],
    [{ ...DEFAULT_TRACE_CONTROLS, updatesPerMessage: 0 }, "updatesPerMessage"],
    [{ ...DEFAULT_TRACE_CONTROLS, updatesPerMessage: MAX_CONTROL_UPDATES_PER_MESSAGE + 1 }, "updatesPerMessage"],
  ] as const)("rejects an invalid %j", (controls, field) => {
    expect(() => createTraceConfigFromControls(controls)).toThrow(field);
  });
});
