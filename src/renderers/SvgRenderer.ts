import type { GridDimensions } from "../simulation/types";
import type { ClientWorldState } from "../state/clientWorldState";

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

    // initialize cells if they dont exist, otherwise redraw them
    const cells = this.cells ?? (this.cells = []);
    for (
      let cellId = 0;
      cellId < world.dimensions.width * world.dimensions.height;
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
