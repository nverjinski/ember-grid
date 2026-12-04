import { describe, expect, it, vi } from "vitest";

import { SvgRenderer } from "./SvgRenderer";
import type { ClientWorldState } from "../state/clientWorldState";
import type { CellStateV1 } from "../telemetry/protocol";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

class FakeSvgElement {
  readonly localName: string;
  readonly ownerDocument: FakeSvgDocument;
  readonly attributes = new Map<string, string>();
  readonly children: FakeSvgElement[] = [];
  parent: FakeSvgElement | undefined;

  constructor(localName: string, ownerDocument: FakeSvgDocument) {
    this.localName = localName;
    this.ownerDocument = ownerDocument;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  appendChild(child: FakeSvgElement): FakeSvgElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }

  descendantsNamed(name: string): FakeSvgElement[] {
    return this.children.flatMap((child) => [
      ...(child.localName === name ? [child] : []),
      ...child.descendantsNamed(name),
    ]);
  }
}

class FakeSvgDocument {
  createElementNS(namespace: string, name: string): FakeSvgElement {
    if (namespace !== SVG_NAMESPACE) throw new Error("expected SVG namespace");
    return new FakeSvgElement(name, this);
  }
}

function makeWorld(width: number, height: number): ClientWorldState {
  const cellsById = new Map<number, CellStateV1>();
  for (let cellId = 0; cellId < width * height; cellId++) {
    cellsById.set(cellId, {
      cellId,
      surfaceFuelLoadGramsPerSquareMeter: 780,
      fuelMoisturePermille: 120,
      temperatureDeciCelsius: 200,
      smokeDensityIndex: 0,
      fireIntensityIndex: 0,
    });
  }

  return {
    dimensions: { width, height },
    fuelBedCodeByCellId: Array(width * height).fill(0),
    cellsById,
    sensorsById: new Map(),
    wind: { direction: "north", speedCentimetersPerSecond: 300 },
    simulationTick: 0,
    lastAppliedSequenceNumber: 0,
    authoritativeWorldChecksum: "0123456789abcdef",
  };
}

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

  it("sizes from the client world when render is called", () => {
    const document = new FakeSvgDocument();
    const container = new FakeSvgElement("div", document);
    const renderer = new SvgRenderer();

    renderer.initialize(container as unknown as HTMLElement);
    renderer.render(makeWorld(2, 1));

    expect(container.children[0].attributes.get("viewBox")).toBe("0 0 2 1");
  });
});

describe("SvgRenderer cell geometry", () => {
  it("places one unit rectangle per cell and reuses it on the next render", () => {
    const document = new FakeSvgDocument();
    const container = new FakeSvgElement("div", document);
    const renderer = new SvgRenderer();
    const world = makeWorld(2, 2);

    renderer.initialize(container as unknown as HTMLElement);
    renderer.render(world);

    const svg = container.children[0];
    const firstRects = svg.descendantsNamed("rect");
    expect(firstRects).toHaveLength(4);
    expect(firstRects.map((rect) => [
      rect.attributes.get("x"),
      rect.attributes.get("y"),
      rect.attributes.get("width"),
      rect.attributes.get("height"),
    ])).toEqual([
      ["0", "0", "1", "1"],
      ["1", "0", "1", "1"],
      ["0", "1", "1", "1"],
      ["1", "1", "1", "1"],
    ]);

    renderer.render(world);
    const secondRects = svg.descendantsNamed("rect");
    expect(secondRects).toHaveLength(4);
    secondRects.forEach((rect, index) => expect(rect).toBe(firstRects[index]));
  });

  it("removes stale cells on a smaller snapshot and grows without duplicates", () => {
    const document = new FakeSvgDocument();
    const container = new FakeSvgElement("div", document);
    const renderer = new SvgRenderer();
    renderer.initialize(container as unknown as HTMLElement);

    renderer.render(makeWorld(2, 2));
    const svg = container.children[0];
    const originalRects = svg.descendantsNamed("rect");

    renderer.render(makeWorld(2, 1));
    const smallerRects = svg.descendantsNamed("rect");
    expect(smallerRects).toHaveLength(2);
    expect(smallerRects[0]).toBe(originalRects[0]);
    expect(smallerRects[1]).toBe(originalRects[1]);
    expect(originalRects[2].parent).toBeUndefined();
    expect(originalRects[3].parent).toBeUndefined();

    renderer.render(makeWorld(3, 2));
    const grownRects = svg.descendantsNamed("rect");
    expect(grownRects).toHaveLength(6);
    expect(grownRects[0]).toBe(originalRects[0]);
    expect(grownRects[1]).toBe(originalRects[1]);
    expect(grownRects[4].attributes.get("x")).toBe("1");
    expect(grownRects[4].attributes.get("y")).toBe("1");

    renderer.render(makeWorld(3, 2));
    expect(svg.descendantsNamed("rect")).toHaveLength(6);
  });
});

describe("SvgRenderer cell colors", () => {
  it("distinguishes fuel beds and updates smoke and fire on a reused cell", () => {
    const document = new FakeSvgDocument();
    const container = new FakeSvgElement("div", document);
    const renderer = new SvgRenderer();
    const world = {
      ...makeWorld(4, 1),
      fuelBedCodeByCellId: [0, 1, 2, 3],
    };

    renderer.initialize(container as unknown as HTMLElement);
    renderer.render(world);
    const rects = container.children[0].descendantsNamed("rect");
    const terrainFills = rects.map((rect) => rect.attributes.get("fill"));
    expect(terrainFills.every((fill) => fill !== undefined)).toBe(true);
    expect(new Set(terrainFills).size).toBe(4);

    const cell = world.cellsById.get(0);
    if (cell === undefined) throw new Error("missing test cell");
    cell.smokeDensityIndex = 200;
    renderer.render(world);
    const smokeFill = rects[0].attributes.get("fill");
    expect(smokeFill).toBeDefined();
    expect(smokeFill).not.toBe(terrainFills[0]);

    cell.fireIntensityIndex = 200;
    renderer.render(world);
    const lowFireFill = rects[0].attributes.get("fill");
    expect(lowFireFill).toBeDefined();
    expect(lowFireFill).not.toBe(smokeFill);

    cell.fireIntensityIndex = 800;
    renderer.render(world);
    const strongFireFill = rects[0].attributes.get("fill");
    expect(strongFireFill).toBeDefined();
    expect(strongFireFill).not.toBe(lowFireFill);

    cell.fireIntensityIndex = 0;
    cell.smokeDensityIndex = 0;
    renderer.render(world);
    expect(rects[0].attributes.get("fill")).toBe(terrainFills[0]);
    expect(container.children[0].descendantsNamed("rect")[0]).toBe(rects[0]);
  });
});

describe("SvgRenderer sensors", () => {
  it("keeps sparse-ID markers above cells and updates status, location, and membership", () => {
    const document = new FakeSvgDocument();
    const container = new FakeSvgElement("div", document);
    const renderer = new SvgRenderer();
    const world = makeWorld(2, 2);
    world.sensorsById.set(3, { sensorId: 3, cellId: 1, kind: "temperature", status: "active" });
    world.sensorsById.set(19, { sensorId: 19, cellId: 2, kind: "smoke", status: "failed" });

    renderer.initialize(container as unknown as HTMLElement);
    renderer.render(world);

    const svg = container.children[0];
    expect(svg.children).toHaveLength(2);
    expect(svg.children[0].descendantsNamed("rect")).toHaveLength(4);
    const markers = svg.children[1].descendantsNamed("circle");
    expect(markers).toHaveLength(2);
    expect(markers.map((marker) => [
      marker.attributes.get("data-sensor-id"),
      marker.attributes.get("cx"),
      marker.attributes.get("cy"),
    ])).toEqual([["3", "1.5", "0.5"], ["19", "0.5", "1.5"]]);
    expect(markers[0].attributes.get("fill")).not.toBe(markers[1].attributes.get("fill"));

    world.sensorsById.set(3, { sensorId: 3, cellId: 3, kind: "temperature", status: "failed" });
    world.sensorsById.delete(19);
    renderer.render(world);
    const updatedMarkers = svg.children[1].descendantsNamed("circle");
    expect(updatedMarkers).toEqual([markers[0]]);
    expect(updatedMarkers[0].attributes.get("cx")).toBe("1.5");
    expect(updatedMarkers[0].attributes.get("cy")).toBe("1.5");
    expect(updatedMarkers[0].attributes.get("fill")).toBe(markers[1].attributes.get("fill"));
    expect(markers[1].parent).toBeUndefined();

    renderer.render(world);
    expect(svg.children[1].descendantsNamed("circle")).toEqual([markers[0]]);
  });
});
