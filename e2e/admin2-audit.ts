/**
 * Auditor visual reutilizable de Big Elephant Admin 2.0 (WCAG 2.2 AA). Se ejecuta DENTRO de la página ya renderizada y mide,
 * sobre el DOM real (no sobre el código):
 *   - desborde horizontal de toda la página;
 *   - texto visible por debajo de 12 px;
 *   - objetivos interactivos menores de 24 px (WCAG 2.5.8);
 *   - contraste real texto/fondo (< 4,5:1 texto normal, < 3:1 texto grande), resolviendo cualquier color CSS con canvas;
 *   - diálogos o menús flotantes que se salen de la pantalla;
 *   - botones/enlaces/campos sin nombre accesible;
 *   - estado de aislamiento: atributo data-be-admin y fuente del cuerpo.
 * No modifica nada de la página. Uso: `const r = await auditPage(page)`; `scripts/admin2/resumen-auditoria.mjs` resume los JSON.
 */
import type { Page } from "@playwright/test";

export interface AuditIssue {
  kind: "overflow-x" | "text-small" | "target-small" | "contrast" | "offscreen" | "no-name";
  detail: string;
}
export interface AuditResult {
  url: string;
  viewport: { w: number; h: number };
  beAdmin: boolean;
  dark: boolean;
  counts: Record<AuditIssue["kind"], number>;
  issues: AuditIssue[];
}

export async function auditPage(page: Page, opts: { maxPerKind?: number } = {}): Promise<AuditResult> {
  const max = opts.maxPerKind ?? 12;
  return page.evaluate((maxPerKind) => {
    const issues: { kind: string; detail: string }[] = [];
    const counts: Record<string, number> = { "overflow-x": 0, "text-small": 0, "target-small": 0, contrast: 0, offscreen: 0, "no-name": 0 };
    const add = (kind: string, detail: string) => {
      counts[kind]++;
      if (counts[kind] <= maxPerKind) issues.push({ kind, detail });
    };
    const root = document.documentElement;
    const vw = root.clientWidth;
    const vh = window.innerHeight;
    if (root.scrollWidth > vw + 1) add("overflow-x", `scrollWidth ${root.scrollWidth} > ${vw}`);

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const over = (top: number[], bottom: number[]): number[] => {
      const a = top[3];
      return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
    };
    const effectiveBg = (el: Element): number[] => {
      const chain: number[][] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3] > 0) chain.push(c);
        if (c[3] >= 1) break;
      }
      let acc: number[] = [255, 255, 255, 1];
      if (getComputedStyle(root).colorScheme.includes("dark") || root.classList.contains("dark")) acc = rgba(getComputedStyle(document.body).backgroundColor).slice(0, 3).concat(1) as number[];
      for (let i = chain.length - 1; i >= 0; i--) acc = over(chain[i], acc);
      return acc;
    };
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const s = getComputedStyle(el);
      return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
    };
    const label = (el: Element) => {
      const id = (el as HTMLElement).dataset?.testid ? `[data-testid=${(el as HTMLElement).dataset.testid}]` : "";
      return `${el.tagName.toLowerCase()}${id}${el.className && typeof el.className === "string" ? "." + el.className.split(/\s+/).slice(0, 2).join(".") : ""}`;
    };

    // Texto: tamaño y contraste, solo de nodos con texto propio visible
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !(n.textContent ?? "").trim()) continue;
      if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName) || !visible(el)) continue;
      seen.add(el);
      const s = getComputedStyle(el);
      const px = parseFloat(s.fontSize);
      if (px < 12 && !el.closest("[aria-hidden='true']")) add("text-small", `${px}px «${(n.textContent ?? "").trim().slice(0, 32)}» ${label(el)}`);
      const fg = rgba(s.color);
      if (fg[3] === 0) continue;
      const bg = effectiveBg(el);
      const fgOn = over(fg, bg);
      const l1 = lum(fgOn), l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const large = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need && !(el as HTMLButtonElement).disabled && !el.closest("[disabled],[aria-disabled='true']")) add("contrast", `${ratio.toFixed(2)}:1 (<${need}) «${(n.textContent ?? "").trim().slice(0, 32)}» ${label(el)}`);
    }

    // Objetivos y nombres accesibles
    for (const el of Array.from(document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=tab]"))) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      const inline = el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p,li,span,td");
      if (!inline && (r.width < 24 || r.height < 24)) add("target-small", `${Math.round(r.width)}×${Math.round(r.height)} ${label(el)}`);
      const name = (el.getAttribute("aria-label") ?? "").trim() || (el.getAttribute("aria-labelledby") ? "x" : "") || (el.textContent ?? "").trim() || (el.getAttribute("title") ?? "").trim() || ((el as HTMLInputElement).labels?.length ? "x" : "") || (el.getAttribute("placeholder") ?? "").trim() || (el.querySelector("img[alt]:not([alt=''])") ? "x" : "");
      if (!name) add("no-name", label(el));
    }

    // Flotantes que se salen de la pantalla
    for (const el of Array.from(document.querySelectorAll("[role=dialog],[role=alertdialog],[data-radix-popper-content-wrapper],[role=menu],[role=listbox]"))) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) add("offscreen", `${label(el)} rect(${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}) vs ${vw}×${vh}`);
    }

    return { url: location.pathname + location.search, viewport: { w: vw, h: vh }, beAdmin: root.hasAttribute("data-be-admin"), dark: root.classList.contains("dark"), counts, issues };
  }, max) as Promise<AuditResult>;
}
