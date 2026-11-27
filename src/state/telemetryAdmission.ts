import type { TelemetrySequenceObservation } from "./telemetrySequenceTracker";
import type { TelemetryTickBatchObservation } from "./telemetryTickBatchTracker";

export type TelemetryAdmissionReason =
  | "sequence-gap"
  | "duplicate"
  | "out-of-order"
  | "batch-anomaly"
  | "awaiting-snapshot";

export type TelemetryAdmissionDecision =
  | { readonly admitted: true; readonly needsSnapshot: false }
  | {
      readonly admitted: false;
      readonly needsSnapshot: boolean;
      readonly reason: TelemetryAdmissionReason;
    };

/**
 * Decide whether a decoded delta can safely update the client world.
 * The caller observes the tick batch only for an in-order sequence while
 * not already awaiting a snapshot; otherwise pass undefined.
 */
export function decideDeltaAdmission(
  sequence: TelemetrySequenceObservation,
  batch: TelemetryTickBatchObservation | undefined,
  needsSnapshot: boolean,
): TelemetryAdmissionDecision {
  switch (sequence.status) {
    case "gap":
      return {
        admitted: false,
        needsSnapshot: true,
        reason: "sequence-gap",
      };
    case "duplicate":
      return {
        admitted: false,
        needsSnapshot,
        reason: "duplicate",
      };
    case "out-of-order":
      return {
        admitted: false,
        needsSnapshot,
        reason: "out-of-order",
      };
    case "in-order":
      break;
  }
  if (needsSnapshot) {
    return {
      admitted: false,
      needsSnapshot: true,
      reason: "awaiting-snapshot",
    };
  }

  if (batch === undefined) {
    throw new Error("sequence status is 'in-order' but batch is missing");
  }

  if (batch.status === "in-order" || batch.status === "tick-complete") {
    return {
      admitted: true,
      needsSnapshot: false,
    };
  }

  return {
    admitted: false,
    needsSnapshot: true,
    reason: "batch-anomaly",
  };
}
