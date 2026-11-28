import { describe, expect, it } from "vitest";

import { checksumWorld } from "../simulation/checksum";
import { createEmptyWorld } from "../simulation/world";
import { createTrace, type TraceConfig } from "../telemetry/trace";
import type { TelemetryMessageV1 } from "../telemetry/protocol";
import { ClientTelemetryStore } from "./clientTelemetryStore";
import type { ClientWorldState } from "./clientWorldState";

const CONFIG: TraceConfig = {
  initialization: { width: 8, height: 8, seed: 42, sensorCount: 4 },
  events: [
    { type: "ignition", tick: 0, cellId: 27, intensityIndex: 800 },
    { type: "wind-shift", tick: 3, direction: "east", speedCentimetersPerSecond: 400 },
  ],
  tickCount: 5,
  updatesPerMessage: 3,
  messagesPerSecond: 3_000,
};

/** Test-only bridge: build the checksum input from reconstructed client data. */
function checksumClientWorld(state: ClientWorldState): string {
  const world = createEmptyWorld(state.dimensions);
  world.tick = state.simulationTick;
  world.wind = { ...state.wind };
  world.terrain.fuelBedCode.set(state.fuelBedCodeByCellId);

  for (let cellId = 0; cellId < world.cellCount; cellId++) {
    const cell = state.cellsById.get(cellId);
    if (cell === undefined) throw new Error(`client cell ${cellId} is missing`);

    world.current.surfaceFuelLoadGramsPerSquareMeter[cellId] =
      cell.surfaceFuelLoadGramsPerSquareMeter;
    world.current.fuelMoisturePermille[cellId] = cell.fuelMoisturePermille;
    world.current.temperatureDeciCelsius[cellId] = cell.temperatureDeciCelsius;
    world.current.smokeDensityIndex[cellId] = cell.smokeDensityIndex;
    world.current.fireIntensityIndex[cellId] = cell.fireIntensityIndex;
  }

  world.sensors = [...state.sensorsById.values()]
    .sort((left, right) => left.sensorId - right.sensorId)
    .map(({ sensorId, cellId, kind, status }) => ({
      id: sensorId,
      cellId,
      kind,
      status,
    }));

  return checksumWorld(world);
}

describe("client replay convergence", () => {
  it.each([42, 99])("matches every completed tick for seed %i", (seed) => {
    const trace = createTrace({
      ...CONFIG,
      initialization: { ...CONFIG.initialization, seed },
    });
    const store = new ClientTelemetryStore();
    let completedTicks = 0;

    for (const entry of trace) {
      const message = JSON.parse(entry.json) as TelemetryMessageV1;
      store.consume(entry.json, 100 + entry.scheduledOffsetMicroseconds / 1000);
      const state = store.getState();
      if (state === undefined) throw new Error("replay did not hydrate a snapshot");

      if (message.kind === "snapshot" ||
        message.tickBatchIndex === message.tickBatchCount - 1) {
        expect(checksumClientWorld(state)).toBe(state.authoritativeWorldChecksum);
        if (message.kind === "delta") completedTicks++;
      } else {
        expect(state.simulationTick).toBe(message.simulationTick - 1);
      }
      expect(store.getHealth().needsSnapshot).toBe(false);
    }

    expect(completedTicks).toBe(CONFIG.tickCount);
    expect(store.getHealth().tickBatch.completedTickCount).toBe(CONFIG.tickCount);
  });

  it("detects a corrupted client cell rather than trusting message metadata", () => {
    const store = new ClientTelemetryStore();
    store.consume(createTrace({ ...CONFIG, tickCount: 0 })[0].json, 100);
    const state = store.getState();
    if (state === undefined) throw new Error("snapshot was not hydrated");

    expect(checksumClientWorld(state)).toBe(state.authoritativeWorldChecksum);
    const cell = state.cellsById.get(0);
    if (cell === undefined) throw new Error("cell zero is missing");
    cell.fireIntensityIndex += 1;
    expect(checksumClientWorld(state)).not.toBe(state.authoritativeWorldChecksum);
  });
});
