import type { GridDimensions } from "../simulation/types";

/** Owns SVG DOM nodes; React will only mount its container later. */
export class SvgRenderer {
  private renderer: SVGSVGElement | undefined;
  private disposed: boolean = false;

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

  dispose(): void {
    if (this.disposed) return;
    this.renderer?.remove();
    this.renderer = undefined;
    this.disposed = true;
  }
}
