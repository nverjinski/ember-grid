import type { GridDimensions } from "../simulation/types";
import type { ClientWorldState } from "../state/clientWorldState";

const TERRAIN_FILLS = ["#708b4e", "#76634b", "#52785b", "#a0835e"] as const;
const SMOKE_FILL = "#8b9298";
const FIRE_FILL = "#e76b36";
const STRONG_FIRE_FILL = "#ffb04a";

/** Owns SVG DOM nodes; React will only mount its container later. */
export class SvgRenderer {
  private renderer: SVGSVGElement | undefined;
  private disposed: boolean = false;
  private cells: SVGRectElement[] | undefined;

  initialize(container: HTMLElement): void {
    if (this.disposed) throw new Error("SvgRenderer has been disposed");
    if (this.renderer !== undefined) return;

    this.renderer = container.ownerDocument.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    );

    container.appendChild(this.renderer);
  }

  resize(dimensions: GridDimensions): void {
    if (this.disposed) return;
    this.renderer?.setAttribute(
      "viewBox",
      `0 0 ${dimensions.width} ${dimensions.height}`,
    );
  }

  render(world: ClientWorldState): void {
    const svg = this.renderer;
    if (this.disposed || svg === undefined) return;

    this.resize(world.dimensions);

    // Keep cell nodes for IDs that still exist and remove nodes beyond the new grid.
    const cells = this.cells ?? (this.cells = []);
    const cellCount = world.dimensions.width * world.dimensions.height;
    for (let cellId = cells.length - 1; cellId >= cellCount; cellId--) {
      cells[cellId].remove();
    }
    cells.length = Math.min(cells.length, cellCount);

    for (
      let cellId = 0;
      cellId < cellCount;
      cellId++
    ) {
      let rect = cells[cellId];
      if (rect === undefined) {
        rect = svg.ownerDocument.createElementNS(
          "http://www.w3.org/2000/svg",
          "rect",
        );
        cells[cellId] = rect;
        svg.appendChild(rect);
      }

      rect.setAttribute("x", String(cellId % world.dimensions.width));
      rect.setAttribute(
        "y",
        String(Math.floor(cellId / world.dimensions.width)),
      );
      rect.setAttribute("width", "1");
      rect.setAttribute("height", "1");

      const cell = world.cellsById.get(cellId);
      if (cell === undefined) throw new Error(`missing client cell ${cellId}`);
      const terrainFill = TERRAIN_FILLS[world.fuelBedCodeByCellId[cellId]];
      if (terrainFill === undefined) {
        throw new RangeError(`unknown fuel-bed code for cell ${cellId}`);
      }

      const fill = cell.fireIntensityIndex >= 750
        ? STRONG_FIRE_FILL
        : cell.fireIntensityIndex > 0
          ? FIRE_FILL
          : cell.smokeDensityIndex > 0
            ? SMOKE_FILL
            : terrainFill;
      rect.setAttribute("fill", fill);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.renderer?.remove();
    this.renderer = undefined;
    this.cells = undefined;
    this.disposed = true;
  }
}
