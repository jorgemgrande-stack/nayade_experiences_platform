/**
 * BE-17 (comprobaciones residuales, laboratorio con administrador efímero): alemán, modo claro, navegación real con el teclado y
 * anchos 1363 / 1699 (los de la incidencia), más capturas para la comparativa antes/después. La preferencia de idioma y de tema es
 * del administrador sintético del laboratorio (nunca de una cuenta real). Página de prueba propia, borrada al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… [STUDIO_SHOT_DIR=ruta] pnpm exec playwright test e2e/studio-be17-residual.spec.ts
 *
 * Antes/después: lanzar el mismo spec sobre la versión anterior (42e5e95e~1 o anterior a #2048) y sobre la actual, con
 * STUDIO_SHOT_DIR distinto; las cifras de desborde del spec original (`studio-be17-desborde-editor`) lo acompañan.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { HAS_ENV, login, createPage, dispose, dismissGuide, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(300_000);

const SHOTS = process.env.STUDIO_SHOT_DIR ?? "";
const SIZES: Array<[number, number]> = [[1699, 900], [1363, 768], [1920, 1080], [1536, 864], [1366, 768], [1280, 720], [1024, 768]];
const PERFILES = [
  { id: "de-claro", locale: "de", theme: "light" },
  { id: "es-claro", locale: "es", theme: "light" },
  { id: "de-oscuro", locale: "de", theme: "dark" },
] as const;

async function medir(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector("header") as HTMLElement;
    const insp = document.querySelector("[data-studio-inspector-scroll]") as HTMLElement | null;
    const w = window.innerWidth;
    const dentro = (el: Element | null) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= w + 0.5; };
    const boton = (re: RegExp) => Array.from(header.querySelectorAll("button")).find((b) => re.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) ?? null;
    return {
      lang: document.documentElement.lang,
      claro: !document.documentElement.classList.contains("dark"),
      docH: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      header: header.scrollWidth - header.clientWidth,
      inspector: insp ? insp.scrollWidth - insp.clientWidth : null,
      publicar: dentro(boton(/ver[öo]ffentlichen|publicar|erneut/i)),
      guardar: dentro(boton(/^guardar|speichern/i)),
      vista: dentro(boton(/vista previa|vorschau/i)),
      mas: dentro(boton(/más opciones|weitere optionen/i)),
    };
  });
}

for (const perfil of PERFILES) {
  test(`BE-17 residual · ${perfil.id}: sin desbordes, acciones visibles y teclado`, async ({ page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem("nayade-admin-theme", t); } catch { /* sin almacenamiento */ } }, perfil.theme);
    await login(page);
    const set = await trpc(page, "uiLocale.set", { locale: perfil.locale });
    expect(set.status, set.error ?? set.raw).toBe(200);
    const { slug } = await createPage(page, "BE-17 residual con un título bastante largo para la prueba", [], "qa-be17r-");
    try {
      const fallos: string[] = [];
      for (const [w, h] of SIZES) {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(`/admin/studio/${slug}`);
        await dismissGuide(page);
        await expect(page.locator("header").first()).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(500);
        const m = await medir(page);
        const tag = `${perfil.id} ${w}x${h}`;
        if (m.lang !== perfil.locale) fallos.push(`${tag}: idioma ${m.lang}, esperado ${perfil.locale}`);
        if (perfil.theme === "light" && !m.claro) fallos.push(`${tag}: no está en modo claro`);
        if (m.docH > 0) fallos.push(`${tag}: documento desborda ${m.docH}`);
        if (m.header > 0) fallos.push(`${tag}: barra desborda ${m.header}`);
        if (m.inspector != null && m.inspector > 0) fallos.push(`${tag}: inspector desborda ${m.inspector}`);
        for (const k of ["publicar", "guardar", "vista", "mas"] as const) if (w >= 640 && !m[k]) fallos.push(`${tag}: ${k} fuera de la ventana`);
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `be17-${perfil.id}-${w}.png`) }); }
      }
      expect(fallos, fallos.join("\n")).toEqual([]);

      // Teclado real: desde la barra, Tab alcanza Guardar, Vista previa y Publicar con foco visible, sin salirse de la ventana
      await page.setViewportSize({ width: 1363, height: 768 });
      await page.goto(`/admin/studio/${slug}`);
      await dismissGuide(page);
      await expect(page.locator("header").first()).toBeVisible({ timeout: 30_000 });
      // Como una persona: se parte del principio del documento y se avanza con Tab (hasta 120 pulsaciones)
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur?.(); document.body.tabIndex = -1; document.body.focus(); window.scrollTo(0, 0); });
      const alcanzados = new Set<string>();
      const ruta: string[] = [];
      for (let i = 0; i < 120 && (!alcanzados.has("vista") || !alcanzados.has("publicar")); i++) {
        await page.keyboard.press("Tab");
        const info = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          const visible = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== "none";
          return { enHeader: !!el.closest("header"), name: (el.getAttribute("aria-label") ?? el.textContent ?? el.tagName).trim().slice(0, 40), dentro: r.left >= -0.5 && r.right <= window.innerWidth + 0.5, visible };
        });
        if (!info) continue;
        ruta.push((info.enHeader ? "H:" : "") + info.name);
        if (!info.enHeader) continue;
        expect(info.dentro, `${perfil.id}: «${info.name}» enfocado fuera de la ventana`).toBe(true);
        if (/guardar|speichern/i.test(info.name)) { alcanzados.add("guardar"); expect.soft(info.visible, "foco visible en Guardar").toBe(true); }
        if (/vista previa|vorschau/i.test(info.name)) { alcanzados.add("vista"); expect.soft(info.visible, "foco visible en Vista previa").toBe(true); }
        if (/ver[öo]ffentlichen|publicar/i.test(info.name)) { alcanzados.add("publicar"); expect.soft(info.visible, "foco visible en Publicar").toBe(true); }
      }
      // Guardar es un botón solo cuando hay cambios sin guardar (el borrador se guarda solo): aquí se exigen Vista previa y Publicar
      expect(["publicar", "vista"].filter((k) => alcanzados.has(k)), `${perfil.id}: Tab debe alcanzar Vista previa y Publicar. Recorrido: ${ruta.slice(0, 30).join(" > ")}`).toEqual(["publicar", "vista"]);
    } finally {
      await dispose(page, slug);
      // Se devuelve el administrador efímero al español (el laboratorio se descarta igualmente)
      await trpc(page, "uiLocale.set", { locale: "es" }).catch(() => undefined);
    }
  });
}
