import { createWildfireResponseScenario } from "../simulation/scenarios";
import type { TraceConfig } from "../telemetry/trace";

export interface TraceControls {
  readonly seed: number;
  readonly messagesPerSecond: number;
  readonly updatesPerMessage: number;
}

export const DEFAULT_TRACE_CONTROLS: TraceControls = {
  seed: 42,
  messagesPerSecond: 3_000,
  updatesPerMessage: 8,
};

const DIMENSIONS = { width: 32, height: 20 } as const;
const SENSOR_COUNT = 16;
const TICK_COUNT = 130;
export const MAX_CONTROL_MESSAGE_RATE = 10_000;
export const MAX_CONTROL_UPDATES_PER_MESSAGE = 640;

/** Convert user-facing controls into one repeatable finite trace workload. */
export function createTraceConfigFromControls(
  controls: TraceControls,
): TraceConfig {
  if (!Number.isInteger(controls.seed) || controls.seed < 0 || controls.seed > 0xffff_ffff) {
    throw new RangeError("seed must be an unsigned 32-bit integer");
  }
  if (!Number.isSafeInteger(controls.messagesPerSecond) ||
    controls.messagesPerSecond < 1 ||
    controls.messagesPerSecond > MAX_CONTROL_MESSAGE_RATE) {
    throw new RangeError(`messagesPerSecond must be between 1 and ${MAX_CONTROL_MESSAGE_RATE}`);
  }
  if (!Number.isSafeInteger(controls.updatesPerMessage) ||
    controls.updatesPerMessage < 1 ||
    controls.updatesPerMessage > MAX_CONTROL_UPDATES_PER_MESSAGE) {
    throw new RangeError(`updatesPerMessage must be between 1 and ${MAX_CONTROL_UPDATES_PER_MESSAGE}`);
  }

  return {
    initialization: {
      ...DIMENSIONS,
      seed: controls.seed,
      sensorCount: SENSOR_COUNT,
    },
    events: createWildfireResponseScenario(DIMENSIONS).events,
    tickCount: TICK_COUNT,
    messagesPerSecond: controls.messagesPerSecond,
    updatesPerMessage: controls.updatesPerMessage,
  };
}
