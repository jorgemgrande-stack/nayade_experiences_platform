/**
 * Elephant Studio · regresión del CLS del lienzo del editor (laboratorio, NO datos de usuarios reales). Antes del arreglo el
 * lienzo medía 0,16 por el desplazamiento del pie; ahora debe quedar por debajo de 0,05 con documentos de 12 y de 60 bloques.
 * Crea páginas «qa-e2e-cls-…» y las borra al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-lienzo-cls.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { test, expect } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, login } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, viewport: { width: 1440, height: 900 } });
test.setTimeout(240_000);

const OBSERVER = `(() => {
  const m = (window.__cls = { v: 0, src: [] });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.hadRecentInput) continue; m.v += e.value; m.src.push({ v: e.value, n: (e.sources || []).map((s) => (s.node && s.node.tagName ? s.node.tagName.toLowerCase() + "." + String(s.node.className).slice(0, 40) : "?")) }); } } ).observe({ type: "layout-shift", buffered: true }); } catch (e) {}
})();`;

const doc = (tag: string, total: number) => {
  const cycle = ["cta", "features", "faq", "stats", "pricing", "button", "tabs", "accordion", "timeline", "testimonials", "cards", "columns"] as const;
  const out: unknown[] = [{ ...createBlock("text"), id: "e1", data: { title: "", html: `<p>${tag} uno</p>`, align: "left" } }];
  for (let i = 0; out.length < total; i++) out.push(createBlock(cycle[i % cycle.length]));
  return out;
};

test("el lienzo del editor no desplaza el pie al pintar (CLS < 0,05, 12 y 60 bloques)", async ({ page, context }) => {
  await context.addInitScript(OBSERVER);
  const slugs: string[] = [];
  const out: string[] = [];
  try {
    await login(page);
    for (const n of [12, 60]) {
      const p = await createPage(page, `QA cls ${n}`, doc(`QA cls ${n}`, n), "qa-e2e-cls-");
      expect(p.save.status, p.save.error).toBe(200);
      slugs.push(p.slug);
      const vals: number[] = [];
      for (let i = 0; i < 3; i++) {
        await page.goto("/admin/studio/" + p.slug, { waitUntil: "domcontentloaded" });
        await dismissGuide(page);
        const fr = await canvasReady(page, n, 90_000);
        await page.waitForTimeout(3000);
        const m = await fr.evaluate(() => (window as any).__cls as { v: number; src: Array<{ v: number; n: string[] }> });
        vals.push(m.v);
        out.push(`${n} bloques, carga ${i + 1}: CLS lienzo = ${m.v.toFixed(4)} ${m.src.length ? JSON.stringify(m.src.slice(0, 3)) : ""}`);
      }
      vals.sort((a, b) => a - b);
      console.log(`[cls-lienzo] LABORATORIO ${n} bloques: mediana ${vals[1].toFixed(4)} (rango ${vals[0].toFixed(4)}-${vals[2].toFixed(4)})`);
      expect(vals[1], `CLS del lienzo con ${n} bloques`).toBeLessThan(0.05);
    }
  } finally {
    for (const l of out) console.log("[cls-lienzo] " + l);
    for (const s of slugs) await dispose(page, s);
  }
});
