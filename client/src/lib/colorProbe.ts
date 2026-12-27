/** Convierte cualquier color CSS que el navegador entienda (rgb, oklch, variables ya resueltas…) en `#rrggbb`. */
export function cssColorToHex(css: string): string | null {
  if (typeof document === "undefined") return null;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  if (!cx) return null;
  cx.clearRect(0, 0, 1, 1);
  cx.fillStyle = "#000";
  cx.fillStyle = css;
  cx.fillRect(0, 0, 1, 1);
  const d = cx.getImageData(0, 0, 1, 1).data;
  if (d[3] < 250) return null;
  return `#${[d[0], d[1], d[2]].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** Color de fondo real que tiene `var(--primary)` dentro de ese elemento (el de la marca o el acento del bloque). */
export function primaryOf(el: HTMLElement, cssVar = "--primary"): string | null {
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;background:var(${cssVar})`;
  el.appendChild(probe);
  const c = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return cssColorToHex(c);
}
