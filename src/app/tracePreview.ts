import { createTrace, type TraceEntry } from "../telemetry/trace";
import {
  createTraceConfigFromControls,
  type TraceControls,
} from "./traceControls";

export interface TracePreview {
  readonly entries: readonly TraceEntry[];
  readonly messageCount: number;
  readonly deltaMessageCount: number;
  readonly scheduledDurationSeconds: number;
}

/** Generate the finite replay input once, before a worker starts posting. */
export function createTracePreview(controls: TraceControls): TracePreview {
  const traceConfig = createTraceConfigFromControls(controls);
  const trace = createTrace(traceConfig);

  return {
    entries: trace,
    messageCount: trace.length,
    deltaMessageCount: trace.length - 1,
    scheduledDurationSeconds:
      trace[trace.length - 1].scheduledOffsetMicroseconds / 1_000_000,
  };
}
