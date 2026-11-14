import { describe, expect, it } from "vitest";

import type { ProducerWorkerEvent } from "./producerProtocol";
import {
  connectProducerWorker,
  type ProducerWorkerScope,
} from "./producerWorkerConnection";

function createScope() {
  let messageListener: ((event: { data: unknown }) => void) | undefined;
  const postedEvents: ProducerWorkerEvent[] = [];

  const scope: ProducerWorkerScope = {
    performance: { now: () => 0 },
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    postMessage: (event) => postedEvents.push(event),
    addEventListener: (_type, listener) => {
      messageListener = listener;
    },
  };

  return {
    scope,
    postedEvents,
    dispatchMessage(data: unknown) {
      expect(messageListener).toBeDefined();
      messageListener?.({ data });
    },
  };
}

describe("connectProducerWorker", () => {
  it("validates and forwards incoming commands to the replay engine", () => {
    const worker = createScope();
    connectProducerWorker(worker.scope);

    worker.dispatchMessage({
      type: "configure",
      runId: 7,
      trace: [{ scheduledOffsetMicroseconds: 0, json: "{}" }],
    });

    expect(worker.postedEvents).toEqual([
      { type: "ready", runId: 7, totalCount: 1 },
    ]);
  });

  it("reports malformed input without passing it to the replay engine", () => {
    const worker = createScope();
    connectProducerWorker(worker.scope);

    worker.dispatchMessage({ type: "start", runId: "not-a-number" });

    expect(worker.postedEvents).toEqual([
      {
        type: "error",
        runId: null,
        message: "invalid producer worker command",
      },
    ]);
  });
});
