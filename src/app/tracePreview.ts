import { createTrace, type TraceEntry } from "../telemetry/trace";
import { summarizeTrace, type TraceDiagnostics } from "./traceDiagnostics";
import {
  createTraceConfigFromControls,
  type TraceControls,
} from "./traceControls";

export interface TracePreview {
  readonly entries: readonly TraceEntry[];
  readonly scheduledDurationSeconds: number;
  readonly diagnostics: TraceDiagnostics;
}

/** Generate the finite replay input once, before a worker starts posting. */
export function createTracePreview(controls: TraceControls): TracePreview {
  const traceConfig = createTraceConfigFromControls(controls);
  const trace = createTrace(traceConfig);
  const diagnostics = summarizeTrace(trace, traceConfig.messagesPerSecond);

  return {
    entries: trace,
    scheduledDurationSeconds:
      trace[trace.length - 1].scheduledOffsetMicroseconds / 1_000_000,
    diagnostics,
  };
}
