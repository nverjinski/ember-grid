export interface TelemetryTickBatch {
  readonly simulationTick: number;
  readonly tickBatchIndex: number;
  readonly tickBatchCount: number;
}

export type TelemetryTickBatchStatus =
  | "in-order"
  | "tick-complete"
  | "unexpected-index"
  | "batch-count-mismatch"
  | "incomplete-previous-tick"
  | "stale-tick";

export interface TelemetryTickBatchObservation extends TelemetryTickBatch {
  readonly status: TelemetryTickBatchStatus;
  /** Undefined when this tick is already stale and has no active expectation. */
  readonly expectedBatchIndex: number | undefined;
  readonly tickComplete: boolean;
}

export interface OpenTelemetryTick {
  readonly simulationTick: number;
  readonly nextExpectedBatchIndex: number;
  readonly tickBatchCount: number;
}

export interface TelemetryTickBatchHealth {
  readonly openTick: OpenTelemetryTick | undefined;
  readonly lastCompletedTick: number | undefined;
  readonly observedBatchCount: number;
  readonly completedTickCount: number;
  readonly incompleteTickCount: number;
  readonly unexpectedBatchIndexCount: number;
  readonly batchCountMismatchCount: number;
  readonly staleTickCount: number;
}

function assertValidTickBatch(batch: TelemetryTickBatch): void {
  if (!Number.isSafeInteger(batch.simulationTick) || batch.simulationTick < 0) {
    throw new RangeError(
      `simulation tick must be a non-negative safe integer; received ${batch.simulationTick}`,
    );
  }
  if (!Number.isSafeInteger(batch.tickBatchCount) || batch.tickBatchCount < 1) {
    throw new RangeError(
      `tick batch count must be a positive safe integer; received ${batch.tickBatchCount}`,
    );
  }
  if (
    !Number.isSafeInteger(batch.tickBatchIndex) ||
    batch.tickBatchIndex < 0 ||
    batch.tickBatchIndex >= batch.tickBatchCount
  ) {
    throw new RangeError(
      `tick batch index must be between 0 and ${batch.tickBatchCount - 1}; received ${batch.tickBatchIndex}`,
    );
  }
}

/** Classifies delta-message progress within simulation ticks. */
export class TelemetryTickBatchTracker {
  private openTick: OpenTelemetryTick | undefined;
  private lastCompletedTick: number | undefined;
  private observedBatchCount = 0;
  private completedTickCount = 0;
  private incompleteTickCount = 0;
  private unexpectedBatchIndexCount = 0;
  private batchCountMismatchCount = 0;
  private staleTickCount = 0;

  observe(batch: TelemetryTickBatch): TelemetryTickBatchObservation {
    assertValidTickBatch(batch);
    this.observedBatchCount++;

    const openTick = this.openTick;
    if (
      (openTick !== undefined &&
        batch.simulationTick < openTick.simulationTick) ||
      (openTick === undefined &&
        this.lastCompletedTick !== undefined &&
        batch.simulationTick <= this.lastCompletedTick)
    ) {
      this.staleTickCount++;
      return {
        ...batch,
        status: "stale-tick",
        expectedBatchIndex: undefined,
        tickComplete: false,
      };
    }

    let foundIncompletePreviousTick = false;
    if (
      openTick !== undefined &&
      batch.simulationTick > openTick.simulationTick
    ) {
      this.incompleteTickCount++;
      this.openTick = undefined;
      foundIncompletePreviousTick = true;
    }

    const currentTick = this.openTick;
    const expectedBatchIndex = currentTick?.nextExpectedBatchIndex ?? 0;

    if (
      currentTick !== undefined &&
      batch.tickBatchCount !== currentTick.tickBatchCount
    ) {
      this.batchCountMismatchCount++;
      return {
        ...batch,
        status: "batch-count-mismatch",
        expectedBatchIndex,
        tickComplete: false,
      };
    }

    if (batch.tickBatchIndex !== expectedBatchIndex) {
      this.unexpectedBatchIndexCount++;
      return {
        ...batch,
        status: "unexpected-index",
        expectedBatchIndex,
        tickComplete: false,
      };
    }

    const tickComplete =
      batch.tickBatchIndex === batch.tickBatchCount - 1;

    if (tickComplete) {
      this.openTick = undefined;
      this.lastCompletedTick = batch.simulationTick;
      this.completedTickCount++;
    } else {
      this.openTick = {
        simulationTick: batch.simulationTick,
        nextExpectedBatchIndex: batch.tickBatchIndex + 1,
        tickBatchCount: batch.tickBatchCount,
      };
    }

    return {
      ...batch,
      status: foundIncompletePreviousTick
        ? "incomplete-previous-tick"
        : tickComplete
          ? "tick-complete"
          : "in-order",
      expectedBatchIndex,
      tickComplete,
    };
  }

  getHealth(): TelemetryTickBatchHealth {
    return {
      openTick: this.openTick,
      lastCompletedTick: this.lastCompletedTick,
      observedBatchCount: this.observedBatchCount,
      completedTickCount: this.completedTickCount,
      incompleteTickCount: this.incompleteTickCount,
      unexpectedBatchIndexCount: this.unexpectedBatchIndexCount,
      batchCountMismatchCount: this.batchCountMismatchCount,
      staleTickCount: this.staleTickCount,
    };
  }

  reset(): void {
    this.openTick = undefined;
    this.lastCompletedTick = undefined;
    this.observedBatchCount = 0;
    this.completedTickCount = 0;
    this.incompleteTickCount = 0;
    this.unexpectedBatchIndexCount = 0;
    this.batchCountMismatchCount = 0;
    this.staleTickCount = 0;
  }
}
