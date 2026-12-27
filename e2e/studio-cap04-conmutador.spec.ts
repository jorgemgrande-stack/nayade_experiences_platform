/**
 * CAP-04 · el selector mensual/anual gobierna también los planes ENLAZADOS al catálogo (global por página).
 * Laboratorio con administrador efímero: crea una página «qa-e2e-cap04-…» con 3 planes enlazados, la publica, alterna el selector y
 * comprueba importes, periodo, enlaces de contratación y que el precio manual no aparece jamás. Se repite a 390 px. Se borra al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cap04-conmutador.spec.ts
 *
 * Credenciales solo del entorno. Si la compilación no lleva la fuente simulada de QA (VITE_PRICE_SIM), todos los planes enlazados
 * quedan «no disponible»: entonces se comprueba esa garantía (ni precio manual ni enlaces de contratación) y el cambio de selector.
 */
import { test, expect, type Page } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, createPage, dispose, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(300_000);
test.use({ trace: "off", video: "off", screenshot: "only-on-failure" });

const MANUAL = "PRECIO-MANUAL-OBSOLETO";
const plan = (name: string, key: string) => ({
  name, price: MANUAL, period: "/ mes", description: "", features: "Una ventaja", buttonLabel: `Contratar ${name}`, buttonUrl: "/contratacion",
  highlighted: "off", priceAnnual: MANUAL + "-ANUAL", periodAnnual: "/ año", priceRefPlan: key, priceRefTariff: "monthly", priceRefV: "1",
});

for (const [name, viewport] of [["escritorio", { width: 1440, height: 900 }], ["móvil 390 px", { width: 390, height: 844 }]] as const) {
  test.describe(`CAP-04 · ${name}`, () => {
    test.use({ baseURL: BASE || undefined, viewport });

    test("el selector gobierna los planes enlazados", async ({ page }: { page: Page }) => {
      await login(page);
      const base = createBlock("pricing");
      const pricing = { ...base, id: "cap04a", data: { ...base.data, title: "Laboratorio CAP-04", billing: "on", plans: [plan("Pro", "plan-pro"), plan("Decimales", "plan-decimales"), plan("Equipo", "plan-equipo")] } };
      const p = await createPage(page, "Laboratorio CAP-04", [pricing], "qa-e2e-cap04-");
      try {
        expect(p.save.status, p.save.error ?? p.save.raw).toBe(200);
        const pub = await trpc(page, "cms.publishPage", { slug: p.slug });
        expect(pub.status, pub.error ?? pub.raw).toBe(200);

        await page.goto("/" + p.slug, { waitUntil: "domcontentloaded" });
        const cards = page.locator("[data-testid='precio-catalogo']");
        await expect(cards).toHaveCount(3, { timeout: 60_000 });
        await expect.poll(async () => cards.evaluateAll((els) => els.filter((e) => e.getAttribute("data-estado") === "loading").length), { timeout: 60_000 }).toBe(0);
        const body = page.locator("body");
        await expect(body).not.toContainText(MANUAL);

        // El selector aparece aunque ningún plan tenga precio anual manual real: hay planes enlazados
        const mensual = page.getByTestId("periodo-mensual"), anual = page.getByTestId("periodo-anual");
        await expect(mensual).toHaveAttribute("aria-checked", "true");
        const sim = (await cards.first().getAttribute("data-estado")) === "available";
        const links = page.locator("article a[href^='/contratacion']");

        // Mensual
        await expect(cards.first()).toHaveAttribute("data-tarifa", "monthly");
        if (sim) {
          await expect(cards.nth(0)).toContainText(/29\s?€/);
          await expect(cards.nth(0)).toContainText("/ mes");
          await expect(cards.nth(1)).toContainText(/29,50\s?€/);
          await expect(cards.nth(2)).toContainText("Consultar precio");
          await expect(links.filter({ hasText: "Contratar Pro" })).toHaveAttribute("href", "/contratacion?plan=plan-pro&periodo=mensual");
          await expect(links.filter({ hasText: "Contratar Equipo" })).toHaveCount(0);
        } else {
          await expect(links).toHaveCount(0);
        }

        // Anual (con teclado: foco + Intro)
        await mensual.focus();
        await expect(mensual).toBeFocused();
        await page.keyboard.press("ArrowRight");
        await expect(anual).toBeFocused();
        await expect(anual).toHaveAttribute("aria-checked", "true");
        await expect.poll(async () => cards.evaluateAll((els) => els.every((e) => e.getAttribute("data-tarifa") === "yearly" && e.getAttribute("data-estado") !== "loading")), { timeout: 60_000 }).toBe(true);
        await expect(body).not.toContainText(MANUAL);
        if (sim) {
          await expect(cards.nth(0)).toContainText(/290\s?€/);
          await expect(cards.nth(0)).toContainText("/ año");
          // Sin tarifa anual publicada: estado existente, sin importe ni enlace
          await expect(cards.nth(1)).toHaveAttribute("data-estado", "retired");
          await expect(cards.nth(1)).toContainText("No disponible");
          await expect(cards.nth(2)).toHaveAttribute("data-estado", "retired");
          await expect(links.filter({ hasText: "Contratar Pro" })).toHaveAttribute("href", "/contratacion?plan=plan-pro&periodo=anual");
          await expect(links.filter({ hasText: "Contratar Decimales" })).toHaveCount(0);
        } else {
          await expect(links).toHaveCount(0);
        }

        // La elección se recuerda en la sesión al recargar y no crea cookies
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByTestId("periodo-anual")).toHaveAttribute("aria-checked", "true", { timeout: 60_000 });
        await expect(page.locator("[data-testid='precio-catalogo']").first()).toHaveAttribute("data-tarifa", "yearly");
        expect((await page.context().cookies()).filter((c) => /periodo|billing/i.test(c.name))).toHaveLength(0);

        // Vuelta a mensual
        await page.getByTestId("periodo-mensual").click();
        await expect(page.locator("[data-testid='precio-catalogo']").first()).toHaveAttribute("data-tarifa", "monthly", { timeout: 60_000 });

        // Sin desbordamiento horizontal
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      } finally {
        await dispose(page, p.slug);
      }
    });
  });
}
