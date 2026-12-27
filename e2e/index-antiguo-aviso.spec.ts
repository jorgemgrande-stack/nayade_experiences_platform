/**
 * Índice antiguo (solo lectura): el HTML apunta a un script de entrada /assets/index-xxxx.js que ya no existe.
 * El guardián de arranque de client/index.html debe, en ≤20 s, recargar UNA vez o mostrar el aviso; nunca bucle.
 * Reproduce el caso C-2 de e2e/admin-blanco-instrumentacion.spec.ts (PR #1580), sin sesión ni datos reales.
 *
 *   BASE_URL=… pnpm exec playwright test e2e/index-antiguo-aviso.spec.ts
 * (CI: workflow «Validación visual (bajo demanda)» con -f spec=e2e/index-antiguo-aviso.spec.ts)
 */
import { test, expect } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
test.skip(!BASE, "Falta BASE_URL");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off" });
test.setTimeout(90_000);

test("índice antiguo: aviso o una única recarga, nunca bucle", async ({ page }) => {
  let documentos = 0;
  let reescrito = "";
  await page.route("**/admin", async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    documentos++;
    const r = await route.fetch();
    const html = await r.text();
    const out = html.replace(/\/assets\/index-[\w-]+\.js/g, (m) => { reescrito = m; return "/assets/index-ANTIGUO0.js"; });
    return route.fulfill({ response: r, body: out });
  });
  await page.goto("/admin", { waitUntil: "load" }).catch(() => {});
  test.skip(!reescrito, "El HTML servido no referencia /assets/index-*.js (no es una compilación de producción)");

  const aviso = page.getByRole("button", { name: /^(Recargar|Neu laden)$/ });
  const resultado = await aviso.waitFor({ state: "visible", timeout: 20_000 }).then(() => "aviso", () => "sin-aviso");
  // Margen para que, si hubo recarga, termine de cargar y se pueda contar
  await page.waitForTimeout(3_000);
  const visible = await aviso.isVisible().catch(() => false);
  const queVio = visible ? "aviso visible" : documentos >= 2 ? "una recarga automática" : "NADA (página en blanco)";
  test.info().annotations.push({ type: "qué ve el usuario", description: `${queVio} · cargas del documento=${documentos} · entry reescrito=${reescrito} · primera espera=${resultado}` });
  console.log(`[ANOTACION] index-antiguo | ${queVio} | documentos=${documentos}`);

  expect(documentos, "máximo 2 cargas del documento (una recarga como mucho)").toBeLessThanOrEqual(2);
  expect(visible || documentos === 2, `a los 20 s debe verse el aviso o haber ocurrido una recarga (${queVio})`).toBeTruthy();
  // Sin bucle: pasado otro tiempo, sigue sin haber más cargas
  await page.waitForTimeout(8_000);
  expect(documentos, "sin bucle de recargas").toBeLessThanOrEqual(2);
});
