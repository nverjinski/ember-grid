import type { TraceEntry } from "../telemetry/trace";
import type { TelemetryMessageV1 } from "../telemetry/protocol";

export interface TraceDiagnostics {
  readonly generatedMessageCount: number;
  readonly deltaMessageCount: number;
  readonly entityUpdateCount: number;
  /** Configured target, not a measured worker posting rate. */
  readonly intendedMessagesPerSecond: number;
  /** Average updates per delta message multiplied by the target message rate. */
  readonly nominalEntityUpdatesPerSecond: number;
}

/** Summarize a generated trace before any replay timing begins. */
export function summarizeTrace(
  entries: readonly TraceEntry[],
  intendedMessagesPerSecond: number,
): TraceDiagnostics {
  let deltaMessageCount = 0;
  let entityUpdateCount = 0;

  for (const entry of entries) {
    const message = JSON.parse(entry.json) as TelemetryMessageV1;
    if (message.kind === "delta") {
      deltaMessageCount++;
      entityUpdateCount += message.updates.length;
    }
  }

  return {
    generatedMessageCount: entries.length,
    deltaMessageCount,
    entityUpdateCount,
    intendedMessagesPerSecond,
    nominalEntityUpdatesPerSecond: deltaMessageCount === 0
      ? 0
      : (entityUpdateCount / deltaMessageCount) * intendedMessagesPerSecond,
  };
}
