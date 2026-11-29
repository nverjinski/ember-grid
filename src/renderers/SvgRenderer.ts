/** Owns SVG DOM nodes; React will only mount its container later. */
export class SvgRenderer {
  private renderer: SVGSVGElement | undefined;
  private disposed: boolean = false;

  initialize(container: HTMLElement): void {
    if (this.renderer !== undefined) return;

    this.renderer = container.ownerDocument.createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    );

    container.appendChild(this.renderer);
  }

  dispose(): void {
    if (this.disposed) return;
    this.renderer?.remove();
    this.renderer = undefined;
    this.disposed = true;
  }
}
