import { describe, expect, it, vi } from "vitest";

import { createProducerWorkerRuntime } from "./producerWorkerRuntime";

describe("createProducerWorkerRuntime", () => {
  it("delegates clock reads and timer scheduling to the worker scope", () => {
    const callback = vi.fn();
    const setTimeout = vi.fn(() => 42);
    const clearTimeout = vi.fn();
    const scope = {
      performance: { now: vi.fn(() => 123.5) },
      setTimeout,
      clearTimeout,
    };

    const runtime = createProducerWorkerRuntime(scope);

    expect(runtime.nowMilliseconds()).toBe(123.5);
    expect(runtime.schedule(callback, 8)).toBe(42);
    expect(setTimeout).toHaveBeenCalledWith(callback, 8);

    runtime.cancel(42);
    expect(clearTimeout).toHaveBeenCalledWith(42);
  });
});
