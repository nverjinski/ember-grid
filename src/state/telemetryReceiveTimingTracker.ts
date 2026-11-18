export interface TelemetryReceiveTimingSample {
  readonly scheduledDeliveryOffsetMicroseconds: number;
  readonly receivedAtMilliseconds: number;
}

export interface TelemetryReceiveTimingObservation extends TelemetryReceiveTimingSample {
  readonly expectedReceivedAtMilliseconds: number;
  /** Signed timing error: negative is early, positive is late. */
  readonly scheduleDeviationMicroseconds: number;
  /** The non-negative late portion of the signed deviation. */
  readonly latenessMicroseconds: number;
}

export interface TelemetryReceiveTimingHealth {
  readonly observedCount: number;
  readonly lateMessageCount: number;
  readonly latestLatenessMicroseconds: number;
  readonly totalLatenessMicroseconds: number;
  readonly averageLatenessMicroseconds: number;
  readonly maximumLatenessMicroseconds: number;
}

function assertValidSample(sample: TelemetryReceiveTimingSample): void {
  if (
    !Number.isSafeInteger(sample.scheduledDeliveryOffsetMicroseconds) ||
    sample.scheduledDeliveryOffsetMicroseconds < 0
  ) {
    throw new RangeError(
      "scheduled delivery offset must be a non-negative safe integer",
    );
  }
  if (
    !Number.isFinite(sample.receivedAtMilliseconds) ||
    sample.receivedAtMilliseconds < 0
  ) {
    throw new RangeError(
      "receive time must be a non-negative finite number of milliseconds",
    );
  }
}

/** Measures main-thread receive drift relative to the first observed message. */
export class TelemetryReceiveTimingTracker {
  private origin: TelemetryReceiveTimingSample | undefined;
  private observedCount = 0;
  private lateMessageCount = 0;
  private latestLatenessMicroseconds = 0;
  private totalLatenessMicroseconds = 0;
  private maximumLatenessMicroseconds = 0;

  observe(
    sample: TelemetryReceiveTimingSample,
  ): TelemetryReceiveTimingObservation {
    assertValidSample(sample);

    if (this.origin === undefined) {
      this.origin = {
        scheduledDeliveryOffsetMicroseconds:
          sample.scheduledDeliveryOffsetMicroseconds,
        receivedAtMilliseconds: sample.receivedAtMilliseconds,
      };
    }

    const logicalElapsedMicroseconds =
      sample.scheduledDeliveryOffsetMicroseconds -
      this.origin.scheduledDeliveryOffsetMicroseconds;
    const actualElapsedMicroseconds =
      Math.round(
        (sample.receivedAtMilliseconds - this.origin.receivedAtMilliseconds) *
          1000,
      );
    const scheduleDeviationMicroseconds =
      actualElapsedMicroseconds - logicalElapsedMicroseconds;
    const latenessMicroseconds = Math.max(
      0,
      scheduleDeviationMicroseconds,
    );
    const expectedReceivedAtMilliseconds =
      this.origin.receivedAtMilliseconds + logicalElapsedMicroseconds / 1000;

    this.observedCount++;
    this.latestLatenessMicroseconds = latenessMicroseconds;
    this.totalLatenessMicroseconds += latenessMicroseconds;
    this.maximumLatenessMicroseconds = Math.max(
      this.maximumLatenessMicroseconds,
      latenessMicroseconds,
    );

    if (latenessMicroseconds > 0) {
      this.lateMessageCount++;
    }

    return {
      ...sample,
      expectedReceivedAtMilliseconds,
      scheduleDeviationMicroseconds,
      latenessMicroseconds,
    };
  }

  getHealth(): TelemetryReceiveTimingHealth {
    return {
      observedCount: this.observedCount,
      lateMessageCount: this.lateMessageCount,
      latestLatenessMicroseconds: this.latestLatenessMicroseconds,
      totalLatenessMicroseconds: this.totalLatenessMicroseconds,
      averageLatenessMicroseconds:
        this.observedCount === 0
          ? 0
          : this.totalLatenessMicroseconds / this.observedCount,
      maximumLatenessMicroseconds: this.maximumLatenessMicroseconds,
    };
  }

  /** Re-anchor the next observation without discarding accumulated health. */
  beginSegment(): void {
    this.origin = undefined;
  }

  reset(): void {
    this.beginSegment();
    this.observedCount = 0;
    this.lateMessageCount = 0;
    this.latestLatenessMicroseconds = 0;
    this.totalLatenessMicroseconds = 0;
    this.maximumLatenessMicroseconds = 0;
  }
}
