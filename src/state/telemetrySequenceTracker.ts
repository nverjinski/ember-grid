export type TelemetrySequenceStatus =
  | "in-order"
  | "gap"
  | "duplicate"
  | "out-of-order";

export interface TelemetrySequenceObservation {
  readonly status: TelemetrySequenceStatus;
  readonly sequenceNumber: number;
  /** The next sequence expected before this observation was processed. */
  readonly expectedSequenceNumber: number;
  /** Number of newly detected missing sequences; nonzero only for a gap. */
  readonly missingCount: number;
}

export interface TelemetrySequenceHealth {
  readonly nextExpectedSequenceNumber: number;
  readonly observedCount: number;
  readonly inOrderCount: number;
  readonly gapCount: number;
  readonly missingSequenceCount: number;
  readonly duplicateCount: number;
  readonly outOfOrderCount: number;
}

/** Classifies bounded trace sequence numbers without deciding apply policy. */
export class TelemetrySequenceTracker {
  private nextExpectedSequenceNumber = 0;
  private observedCount = 0;
  private inOrderCount = 0;
  private gapCount = 0;
  private missingSequenceCount = 0;
  private duplicateCount = 0;
  private outOfOrderCount = 0;
  private readonly seenSequenceNumbers = new Set<number>();

  observe(sequenceNumber: number): TelemetrySequenceObservation {
    if (!Number.isSafeInteger(sequenceNumber) || sequenceNumber < 0) {
      throw new RangeError(
        `sequence number must be a non-negative safe integer; received ${sequenceNumber}`,
      );
    }

    const expectedSequenceNumber = this.nextExpectedSequenceNumber;
    this.observedCount++;

    if (this.seenSequenceNumbers.has(sequenceNumber)) {
      this.duplicateCount++;
      return {
        status: "duplicate",
        sequenceNumber,
        expectedSequenceNumber,
        missingCount: 0,
      };
    }

    this.seenSequenceNumbers.add(sequenceNumber);

    if (sequenceNumber < expectedSequenceNumber) {
      this.outOfOrderCount++;
      return {
        status: "out-of-order",
        sequenceNumber,
        expectedSequenceNumber,
        missingCount: 0,
      };
    }

    if (sequenceNumber === expectedSequenceNumber) {
      this.inOrderCount++;
      this.nextExpectedSequenceNumber++;
      return {
        status: "in-order",
        sequenceNumber,
        expectedSequenceNumber,
        missingCount: 0,
      };
    }

    const missingCount = sequenceNumber - expectedSequenceNumber;
    this.gapCount++;
    this.missingSequenceCount += missingCount;
    this.nextExpectedSequenceNumber = sequenceNumber + 1;

    return {
      status: "gap",
      sequenceNumber,
      expectedSequenceNumber,
      missingCount,
    };
  }

  getHealth(): TelemetrySequenceHealth {
    return {
      nextExpectedSequenceNumber: this.nextExpectedSequenceNumber,
      observedCount: this.observedCount,
      inOrderCount: this.inOrderCount,
      gapCount: this.gapCount,
      missingSequenceCount: this.missingSequenceCount,
      duplicateCount: this.duplicateCount,
      outOfOrderCount: this.outOfOrderCount,
    };
  }

  reset(): void {
    this.nextExpectedSequenceNumber = 0;
    this.observedCount = 0;
    this.inOrderCount = 0;
    this.gapCount = 0;
    this.missingSequenceCount = 0;
    this.duplicateCount = 0;
    this.outOfOrderCount = 0;
    this.seenSequenceNumbers.clear();
  }
}
