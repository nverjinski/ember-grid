import { describe, expect, it } from "vitest";

import { createTrace, type TraceEntry } from "../telemetry/trace";
import type { DeltaMessageV1 } from "../telemetry/protocol";
import {
  TelemetryEventChannel,
  type TelemetryTransport,
  type TelemetryTransportEvent,
  type TelemetryTransportEventType,
  type TelemetryTransportListener,
} from "../telemetry/transport";
import { ReplaySession } from "./replaySession";

class FakeTransport implements TelemetryTransport {
  private readonly channel = new TelemetryEventChannel();
  readonly commands: string[] = [];

  emit(event: TelemetryTransportEvent): void { this.channel.publish(event); }
  subscribe<T extends TelemetryTransportEventType>(type: T, listener: TelemetryTransportListener<T>): () => void {
    return this.channel.subscribe(type, listener);
  }
  start(): void { this.commands.push("start"); }
  pause(): void { this.commands.push("pause"); }
  reset(): void { this.commands.push("reset"); }
  stop(): void { this.commands.push("stop"); }
  dispose(): void { this.commands.push("dispose"); this.channel.clear(); }
}

function trace(): readonly TraceEntry[] {
  return createTrace({
    initialization: { width: 2, height: 2, seed: 42, sensorCount: 1 },
    tickCount: 1,
    updatesPerMessage: 10,
    messagesPerSecond: 1_000,
  });
}

describe("ReplaySession", () => {
  it("exposes accepted client-state changes without notifying for rejected deltas", () => {
    const entries = trace();
    const transport = new FakeTransport();
    const session = new ReplaySession(entries, 7, transport);
    const observedSequences: Array<number | undefined> = [];
    session.subscribeClientState((state) => observedSequences.push(state?.lastAppliedSequenceNumber));

    expect(session.getClientState()).toBeUndefined();
    expect(observedSequences).toEqual([]);

    transport.emit({ type: "telemetry", runId: 8, json: entries[0].json, receivedAtMilliseconds: 100 });
    expect(observedSequences).toEqual([]);

    transport.emit({ type: "telemetry", runId: 7, json: entries[0].json, receivedAtMilliseconds: 100 });
    transport.emit({ type: "telemetry", runId: 7, json: entries[1].json, receivedAtMilliseconds: 101 });
    transport.emit({ type: "telemetry", runId: 7, json: entries[1].json, receivedAtMilliseconds: 102 });

    expect(session.getClientState()?.lastAppliedSequenceNumber).toBe(1);
    expect(observedSequences).toEqual([0, 1]);
    expect(session.getSnapshot()).toMatchObject({
      receivedCount: 3,
      appliedCount: 2,
      appliedEntityUpdateCount: (JSON.parse(entries[1].json) as DeltaMessageV1).updates.length,
      rejectedCount: 1,
    });

    session.reset();
    session.reset();
    expect(session.getClientState()).toBeUndefined();
    expect(observedSequences).toEqual([0, 1, undefined]);
    expect(session.getSnapshot()).toMatchObject({
      receivedCount: 0,
      appliedCount: 0,
      appliedEntityUpdateCount: 0,
      rejectedCount: 0,
    });
  });

  it("reports a fresh snapshot and stops notifying after unsubscribe or disposal", () => {
    const entries = trace();
    const transport = new FakeTransport();
    const session = new ReplaySession(entries, 7, transport);
    const observedStates = [] as Array<ReturnType<ReplaySession["getClientState"]>>;
    const unsubscribe = session.subscribeClientState((state) => observedStates.push(state));

    transport.emit({ type: "telemetry", runId: 7, json: entries[0].json, receivedAtMilliseconds: 100 });
    transport.emit({ type: "telemetry", runId: 7, json: entries[0].json, receivedAtMilliseconds: 101 });
    expect(observedStates).toHaveLength(2);
    expect(observedStates[0]).not.toBe(observedStates[1]);

    unsubscribe();
    unsubscribe();
    transport.emit({ type: "telemetry", runId: 7, json: entries[1].json, receivedAtMilliseconds: 102 });
    expect(observedStates).toHaveLength(2);

    session.dispose();
    transport.emit({ type: "telemetry", runId: 7, json: entries[0].json, receivedAtMilliseconds: 103 });
    session.subscribeClientState(() => observedStates.push(session.getClientState()));
    expect(observedStates).toHaveLength(2);
    expect(session.getClientState()).toBeUndefined();
  });

  it("counts posted and received messages independently and hydrates the client", () => {
    const entries = trace();
    const transport = new FakeTransport();
    const session = new ReplaySession(entries, 7, transport);
    transport.emit({ type: "state", runId: 7, state: "ready" });
    session.start();
    transport.emit({ type: "state", runId: 7, state: "running" });

    entries.forEach((entry, index) => {
      transport.emit({ type: "telemetry", runId: 7, json: entry.json, receivedAtMilliseconds: 100 + index });
    });
    transport.emit({ type: "progress", runId: 7, postedCount: entries.length, totalCount: entries.length });
    transport.emit({ type: "state", runId: 7, state: "complete" });

    expect(transport.commands).toEqual(["start"]);
    expect(session.getSnapshot()).toMatchObject({
      state: "complete",
      postedCount: entries.length,
      receivedCount: entries.length,
      appliedCount: entries.length,
      appliedEntityUpdateCount: entries.slice(1).reduce(
        (total, entry) => total + (JSON.parse(entry.json) as DeltaMessageV1).updates.length,
        0,
      ),
      rejectedCount: 0,
      clientTick: 1,
      needsSnapshot: false,
      error: undefined,
    });
  });

  it("keeps a decode failure separate from decoded-message rejections", () => {
    const entries = trace();
    const transport = new FakeTransport();
    const session = new ReplaySession(entries, 7, transport);

    transport.emit({ type: "telemetry", runId: 7, json: entries[0].json, receivedAtMilliseconds: 100 });
    transport.emit({ type: "telemetry", runId: 7, json: "not json", receivedAtMilliseconds: 101 });

    expect(session.getSnapshot()).toMatchObject({
      receivedCount: 2,
      appliedCount: 1,
      appliedEntityUpdateCount: 0,
      rejectedCount: 0,
    });
    expect(session.getSnapshot().error).toBeDefined();
    expect(transport.commands).toEqual(["stop"]);
  });

  it("reanchors timing on resume and clears counters on reset", () => {
    const entries = trace();
    const transport = new FakeTransport();
    const session = new ReplaySession(entries, 7, transport);
    transport.emit({ type: "state", runId: 7, state: "ready" });
    session.start();
    transport.emit({ type: "state", runId: 7, state: "running" });
    transport.emit({ type: "telemetry", runId: 7, json: entries[0].json, receivedAtMilliseconds: 100 });
    session.pause();
    transport.emit({ type: "state", runId: 7, state: "paused" });
    session.start();
    transport.emit({ type: "state", runId: 7, state: "running" });
    for (const entry of entries.slice(1)) {
      transport.emit({ type: "telemetry", runId: 7, json: entry.json, receivedAtMilliseconds: 500 });
    }

    expect(session.getSnapshot().latestLatenessMicroseconds).toBe(0);
    session.reset();
    expect(transport.commands).toEqual(["start", "pause", "start", "reset"]);
    expect(session.getSnapshot()).toMatchObject({ postedCount: 0, receivedCount: 0, lateMessageCount: 0, clientTick: undefined });
  });

  it("ignores stale runs and events after disposal", () => {
    const transport = new FakeTransport();
    const session = new ReplaySession(trace(), 7, transport);
    transport.emit({ type: "progress", runId: 8, postedCount: 99, totalCount: 99 });
    expect(session.getSnapshot().postedCount).toBe(0);
    session.dispose();
    session.dispose();
    transport.emit({ type: "progress", runId: 7, postedCount: 99, totalCount: 99 });
    expect(session.getSnapshot().postedCount).toBe(0);
    expect(transport.commands).toEqual(["dispose"]);
  });
});
