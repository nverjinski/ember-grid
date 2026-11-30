import { describe, expect, it, vi } from "vitest";

import { SvgRenderer } from "./SvgRenderer";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

describe("SvgRenderer mount lifecycle", () => {
  it("mounts one SVG in the container and disposes idempotently", () => {
    const svg = { remove: vi.fn() };
    const createElementNS = vi.fn(() => svg);
    const appendChild = vi.fn();
    const container = {
      ownerDocument: { createElementNS },
      appendChild,
    } as unknown as HTMLElement;
    const renderer = new SvgRenderer();

    renderer.initialize(container);

    expect(createElementNS).toHaveBeenCalledExactlyOnceWith(SVG_NAMESPACE, "svg");
    expect(appendChild).toHaveBeenCalledExactlyOnceWith(svg);

    renderer.dispose();
    renderer.dispose();
    expect(svg.remove).toHaveBeenCalledTimes(1);
    expect(() => renderer.initialize(container)).toThrow("SvgRenderer has been disposed");
    expect(appendChild).toHaveBeenCalledTimes(1);
  });
});

describe("SvgRenderer sizing", () => {
  it("maps grid dimensions to the SVG viewBox", () => {
    const svg = { setAttribute: vi.fn(), remove: vi.fn() };
    const container = {
      ownerDocument: { createElementNS: () => svg },
      appendChild: vi.fn(),
    } as unknown as HTMLElement;
    const renderer = new SvgRenderer();

    renderer.initialize(container);
    renderer.resize({ width: 32, height: 20 });

    expect(svg.setAttribute).toHaveBeenCalledWith("viewBox", "0 0 32 20");
  });
});
