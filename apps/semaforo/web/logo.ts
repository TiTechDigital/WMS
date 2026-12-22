/** The mark: an S in two halves, what comes in and what goes out. The line between them is what is left. */
const TOP = "M100 16H34L20 30V56L34 70H46L66 50H40V36H80Z", BOTTOM = "M20 104H86L100 90V64L86 50H74L54 70H80V84H40Z";

export function logo(size: number): SVGSVGElement {
  const make = <K extends keyof SVGElementTagNameMap>(tag: K, a: Record<string, string>) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };
  const svg = make("svg", { viewBox: "16 12 88 96", width: String(Math.round(size * 88 / 96)), height: String(size), "aria-hidden": "true", class: "logo" });
  svg.append(make("path", { d: TOP, fill: "currentColor" }), make("path", { d: BOTTOM, class: "sky" }));
  return svg;
}
