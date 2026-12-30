/**
 * BE-17: el editor Elephant Studio no desborda horizontalmente a ningún ancho habitual y sus acciones principales
 * quedan dentro de la ventana. Página independiente de prueba (no toca la portada ni borradores ajenos), borrada al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-be17-desborde-editor.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { HAS_ENV, login, createPage, dispose, dismissGuide } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(300_000);

const SIZES: Array<[number, number]> = [[2560, 1440], [2048, 1152], [1920, 1080], [1680, 1050], [1536, 864], [1440, 900], [1366, 768], [1280, 720], [1024, 768]];

async function medir(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector("header") as HTMLElement;
    const insp = document.querySelector("[data-studio-inspector-scroll]") as HTMLElement | null;
    const w = window.innerWidth;
    const dentro = (el: Element | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.left >= -0.5 && r.right <= w + 0.5;
    };
    const boton = (re: RegExp) => Array.from(header.querySelectorAll("button")).find((b) => re.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) ?? null;
    return {
      docH: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      header: header.scrollWidth - header.clientWidth,
      inspector: insp ? insp.scrollWidth - insp.clientWidth : null,
      publicar: dentro(boton(/publicar/i)),
      guardar: dentro(boton(/^guardar|speichern/i)),
      vista: dentro(boton(/vista previa|vorschau/i)),
      mas: dentro(boton(/más opciones|weitere optionen/i)),
    };
  });
}

test("BE-17: sin desbordes en la barra ni en el inspector, acciones principales visibles", async ({ page }) => {
  await login(page);
  const { slug } = await createPage(page, "BE-17 desborde del editor con un título bastante largo para la prueba", [], "qa-be17-");
  try {
    const fallos: string[] = [];
    for (const [w, h] of SIZES) {
      await page.setViewportSize({ width: w, height: h });
      for (const estado of ["ambos", "izquierdo", "derecho", "ninguno"] as const) {
        await page.goto(`/admin/studio/${slug}`);
        await dismissGuide(page);
        await expect(page.locator("header").first()).toBeVisible({ timeout: 30_000 });
        const alternar = async (nombre: RegExp) => { await page.getByRole("button", { name: nombre }).first().click({ timeout: 3000 }); };
        if (estado === "izquierdo" || estado === "ninguno") await alternar(/Ocultar inspector/).catch(() => undefined);
        if (estado === "derecho" || estado === "ninguno") await alternar(/Ocultar panel izquierdo/).catch(() => undefined);
        await page.waitForTimeout(400);
        const m = await medir(page);
        const tag = `${w}x${h} ${estado}`;
        if (m.docH > 0) fallos.push(`${tag}: documento desborda ${m.docH}`);
        if (m.header > 0) fallos.push(`${tag}: barra desborda ${m.header}`);
        if (m.inspector != null && m.inspector > 0) fallos.push(`${tag}: inspector desborda ${m.inspector}`);
        for (const k of ["publicar", "guardar", "vista", "mas"] as const) {
          if (w >= 640 && !m[k]) fallos.push(`${tag}: ${k} fuera de la ventana`);
        }
      }
    }
    expect(fallos, fallos.join("\n")).toEqual([]);
  } finally {
    await dispose(page, slug);
  }
});
