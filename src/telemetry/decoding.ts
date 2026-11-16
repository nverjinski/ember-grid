import { FUEL_BED_PROFILES } from "../simulation/fuelBeds";
import {
  NORMALIZED_INDEX_MAX,
  SENSOR_KINDS,
  SENSOR_STATUSES,
  WIND_DIRECTIONS,
} from "../simulation/types";
import {
  TELEMETRY_PROTOCOL_VERSION,
  type TelemetryMessageV1,
} from "./protocol";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0
  );
}

function isIntegerInRange(
  value: unknown,
  minimum: number,
  maximum: number,
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function isStringMember(value: unknown, members: readonly string[]): boolean {
  return typeof value === "string" && members.includes(value);
}

function invalidTelemetryMessage(reason: string): never {
  throw new TypeError(`invalid telemetry message: ${reason}`);
}

function isValidSnapshotPayload(message: Record<string, unknown>): boolean {
  const snapshot = message.snapshot;
  if (!isRecord(snapshot)) return false;

  const dimensions = snapshot.dimensions;
  if (!isRecord(dimensions)) return false;

  const { width, height } = dimensions;
  if (
    !isIntegerInRange(width, 1, Number.MAX_SAFE_INTEGER) ||
    !isIntegerInRange(height, 1, Number.MAX_SAFE_INTEGER)
  ) {
    return false;
  }

  const cellCount = width * height;
  if (!Number.isSafeInteger(cellCount)) return false;

  const fuelBedCodes = snapshot.fuelBedCodeByCellId;
  if (!Array.isArray(fuelBedCodes) || fuelBedCodes.length !== cellCount) {
    return false;
  }
  for (const code of fuelBedCodes) {
    if (
      !isIntegerInRange(code, 0, 255) ||
      !FUEL_BED_PROFILES.some((profile) => profile.code === code)
    ) {
      return false;
    }
  }

  const cells = snapshot.cells;
  if (!Array.isArray(cells) || cells.length !== cellCount) return false;
  for (let cellId = 0; cellId < cells.length; cellId += 1) {
    const cell = cells[cellId];
    if (
      !isRecord(cell) ||
      cell.cellId !== cellId ||
      !isIntegerInRange(
        cell.surfaceFuelLoadGramsPerSquareMeter,
        0,
        65_535,
      ) ||
      !isIntegerInRange(cell.fuelMoisturePermille, 0, 65_535) ||
      !isIntegerInRange(cell.temperatureDeciCelsius, -32_768, 32_767) ||
      !isIntegerInRange(cell.smokeDensityIndex, 0, NORMALIZED_INDEX_MAX) ||
      !isIntegerInRange(cell.fireIntensityIndex, 0, NORMALIZED_INDEX_MAX)
    ) {
      return false;
    }
  }

  const sensors = snapshot.sensors;
  if (!Array.isArray(sensors)) return false;
  const sensorIds = new Set<number>();
  for (const sensor of sensors) {
    if (
      !isRecord(sensor) ||
      !isNonNegativeSafeInteger(sensor.sensorId) ||
      sensorIds.has(sensor.sensorId) ||
      !isIntegerInRange(sensor.cellId, 0, cellCount - 1) ||
      !isStringMember(sensor.kind, SENSOR_KINDS) ||
      !isStringMember(sensor.status, SENSOR_STATUSES)
    ) {
      return false;
    }
    sensorIds.add(sensor.sensorId);
  }

  const wind = snapshot.wind;
  if (
    !isRecord(wind) ||
    !isStringMember(wind.direction, WIND_DIRECTIONS) ||
    !isNonNegativeSafeInteger(wind.speedCentimetersPerSecond)
  ) {
    return false;
  }

  return true;
}

function isValidDeltaPayload(message: Record<string, unknown>): boolean {
  const { tickBatchIndex, tickBatchCount, updates } = message;
  if (
    !isNonNegativeSafeInteger(tickBatchIndex) ||
    !isIntegerInRange(tickBatchCount, 1, Number.MAX_SAFE_INTEGER) ||
    tickBatchIndex >= tickBatchCount ||
    !Array.isArray(updates)
  ) {
    return false;
  }

  const cellIds = new Set<number>();
  const sensorIds = new Set<number>();
  let hasWindUpdate = false;

  for (const update of updates) {
    if (!isRecord(update)) return false;

    switch (update.entityType) {
      case "cell":
        if (
          !isNonNegativeSafeInteger(update.cellId) ||
          cellIds.has(update.cellId) ||
          !isIntegerInRange(
            update.surfaceFuelLoadGramsPerSquareMeter,
            0,
            65_535,
          ) ||
          !isIntegerInRange(update.fuelMoisturePermille, 0, 65_535) ||
          !isIntegerInRange(
            update.temperatureDeciCelsius,
            -32_768,
            32_767,
          ) ||
          !isIntegerInRange(
            update.smokeDensityIndex,
            0,
            NORMALIZED_INDEX_MAX,
          ) ||
          !isIntegerInRange(
            update.fireIntensityIndex,
            0,
            NORMALIZED_INDEX_MAX,
          )
        ) {
          return false;
        }
        cellIds.add(update.cellId);
        break;
      case "sensor":
        if (
          !isNonNegativeSafeInteger(update.sensorId) ||
          sensorIds.has(update.sensorId) ||
          !isNonNegativeSafeInteger(update.cellId) ||
          !isStringMember(update.kind, SENSOR_KINDS) ||
          !isStringMember(update.status, SENSOR_STATUSES)
        ) {
          return false;
        }
        sensorIds.add(update.sensorId);
        break;
      case "wind":
        if (
          hasWindUpdate ||
          !isStringMember(update.direction, WIND_DIRECTIONS) ||
          !isNonNegativeSafeInteger(update.speedCentimetersPerSecond)
        ) {
          return false;
        }
        hasWindUpdate = true;
        break;
      default:
        return false;
    }
  }

  return true;
}

/** Parses and validates a serialized telemetry protocol V1 message. */
export function decodeTelemetryMessageV1(json: string): TelemetryMessageV1 {
  const message: unknown = JSON.parse(json);

  if (!isRecord(message)) invalidTelemetryMessage("root must be an object");
  if (message.protocolVersion !== TELEMETRY_PROTOCOL_VERSION) {
    invalidTelemetryMessage("unsupported protocol version");
  }
  if (message.kind !== "snapshot" && message.kind !== "delta") {
    invalidTelemetryMessage("unsupported message kind");
  }
  if (!isNonNegativeSafeInteger(message.sequenceNumber)) {
    invalidTelemetryMessage("sequenceNumber must be a non-negative safe integer");
  }
  if (!isNonNegativeSafeInteger(message.simulationTick)) {
    invalidTelemetryMessage("simulationTick must be a non-negative safe integer");
  }
  if (
    !isNonNegativeSafeInteger(message.scheduledDeliveryOffsetMicroseconds)
  ) {
    invalidTelemetryMessage(
      "scheduledDeliveryOffsetMicroseconds must be a non-negative safe integer",
    );
  }
  if (
    typeof message.authoritativeWorldChecksum !== "string" ||
    !/^[0-9a-f]{16}$/.test(message.authoritativeWorldChecksum)
  ) {
    invalidTelemetryMessage(
      "authoritativeWorldChecksum must be 16 lowercase hexadecimal characters",
    );
  }
  if (message.kind === "snapshot" && !isValidSnapshotPayload(message)) {
    invalidTelemetryMessage("invalid snapshot payload");
  }
  if (message.kind === "delta" && !isValidDeltaPayload(message)) {
    invalidTelemetryMessage("invalid delta payload");
  }

  // The common envelope and kind-specific payload have both been validated.
  return message as unknown as TelemetryMessageV1;
}
