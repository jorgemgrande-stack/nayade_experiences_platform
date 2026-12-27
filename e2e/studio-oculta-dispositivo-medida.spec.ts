/**
 * Medición: «ocultar por dispositivo» a 768 y 390 px. Decide si el fallo visto en el recorrido de autonomía era del spec o del producto.
 * Toque o ratón reales sobre la interfaz; la API solo LEE el borrador. Empresa de laboratorio, página «qa-e2e-oculta-…» que se borra.
 * Cada medida se escribe con «[MED]» y el test solo falla al final si el paso 6 no se cumple.
 */
import { test, expect, devices, type Locator, type Page } from "@playwright/test";
import { HAS_ENV, canvasReady, dismissGuide, dispose, login, rnd } from "./studio-cierre-helpers";
import { nuevoContexto, anadirBloque, bloquesDe, cerrarCapas, crearPaginaUI, inspector } from "./studio-autonomia-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(300_000);

const { defaultBrowserType: _t, ...pixel } = devices["Pixel 7"];

async function estado(page: Page, etiqueta: string) {
  const ins = inspector(page);
  const visible = await ins.isVisible().catch(() => false);
  const miga = visible ? ((await ins.locator("nav[aria-label='Dónde estás']").innerText().catch(() => "")) || "(sin miga)").replace(/\s+/g, " ") : "-";
  const cuenta = async (l: Locator) => l.count().catch(() => -1);
  const datos = {
    inspector: visible,
    miga,
    botonInspector: (await page.getByRole("button", { name: /^(Mostrar|Ocultar) inspector$/ }).first().getAttribute("aria-label").catch(() => null)) ?? "?",
    flotanteOpciones: await cuenta(page.getByRole("button", { name: /^Opciones de «/ })),
    cortina: await cuenta(page.locator("button[aria-hidden='true'][tabindex='-1'].absolute")),
    menuAbierto: await cuenta(page.getByRole("menu")),
    panelIzquierdo: await page.getByRole("tab", { name: "Añadir" }).isVisible().catch(() => false),
    pestanaAvanzado: visible ? await cuenta(ins.getByRole("tab", { name: "Avanzado", exact: true })) : -1,
  };
  console.log(`[MED] ${etiqueta} ${JSON.stringify(datos)}`);
  return datos;
}

async function recorrido(page: Page, ancho: number, tactil: boolean) {
  const pulsar = async (l: Locator, opts: Record<string, unknown> = {}) => (tactil ? l.tap({ timeout: 15_000, ...opts }) : l.click({ timeout: 15_000, ...opts }));
  const token = rnd();
  const slug = `qa-e2e-oculta-${token}`;
  let creada = false;
  const ok: Record<string, boolean> = {};
  try {
    await login(page);
    await crearPaginaUI(page, `QA oculta ${token}`, slug);
    creada = true;
    const id = await anadirBloque(page, slug, "Botón", /^Botón: /, "button");
    await cerrarCapas(page);
    await estado(page, "00 inicio, capas cerradas");

    // 1. Seleccionar el bloque tocando el lienzo
    const fr = await canvasReady(page, 1);
    await pulsar(fr.locator(`[data-studio-block="${id}"]`).first(), { position: { x: 12, y: 12 } });
    await page.waitForTimeout(600);
    await estado(page, "01 tras tocar el bloque");

    // 2. Abrir el inspector
    const ins = inspector(page);
    if (!(await ins.isVisible().catch(() => false))) {
      const fl = page.getByRole("button", { name: /^Opciones de «/ });
      if (await fl.isVisible().catch(() => false)) { await pulsar(fl); console.log("[MED] 02 pulsado «Opciones de…»"); }
      else { await pulsar(page.getByRole("button", { name: "Mostrar inspector", exact: true })); console.log("[MED] 02 pulsado «Mostrar inspector»"); }
      await page.waitForTimeout(500);
    }
    const e2 = await estado(page, "02 inspector abierto");
    ok.p2 = e2.inspector;

    // 3. «Más opciones» → modo profesional, midiendo cada instante
    const mas = page.getByRole("button", { name: "Más opciones", exact: true });
    await pulsar(mas);
    await page.waitForTimeout(300);
    await estado(page, "03a con el menú «Más opciones» abierto");
    await pulsar(page.getByRole("menuitem", { name: "Pasar al modo profesional" }));
    for (const ms of [0, 300, 1200]) {
      if (ms) await page.waitForTimeout(ms === 300 ? 300 : 900);
      await estado(page, `03b +${ms} ms tras elegir modo profesional`);
    }

    // 4. ¿Sigue el inspector abierto con el mismo bloque?
    const e4 = await estado(page, "04 comprobación");
    ok.p4 = e4.inspector && /Bot/i.test(e4.miga);
    console.log(`[MED] 04 el inspector sigue abierto con el mismo bloque: ${ok.p4}`);

    // 5. Si no, reabrirlo y buscar «Visible en» en Avanzado
    if (!e4.inspector) {
      const fl = page.getByRole("button", { name: /^Opciones de «/ });
      if (await fl.isVisible().catch(() => false)) { await pulsar(fl); console.log("[MED] 05 reabierto con «Opciones de…»"); }
      else if (await page.getByRole("button", { name: "Mostrar inspector", exact: true }).isVisible().catch(() => false)) { await pulsar(page.getByRole("button", { name: "Mostrar inspector", exact: true })); console.log("[MED] 05 reabierto con «Mostrar inspector»"); }
      else console.log("[MED] 05 NO hay forma visible de reabrir el inspector (ni «Opciones de…» ni «Mostrar inspector»)");
      await page.waitForTimeout(500);
      await estado(page, "05 tras reabrir");
    }
    const av = ins.getByRole("tab", { name: "Avanzado", exact: true });
    ok.p5 = await av.isVisible().catch(() => false);
    if (ok.p5) {
      await pulsar(av);
      console.log(`[MED] 05 «Visible en» en Avanzado: ${await ins.getByText("Visible en", { exact: true }).count()} · interruptor Móvil: ${await ins.getByRole("switch", { name: "Móvil" }).count()}`);
    }

    // 6. Ocultar en móvil, guardar, reabrir y comprobar
    if (ok.p5) {
      await pulsar(ins.getByRole("switch", { name: "Móvil" }));
      await expect.poll(async () => JSON.stringify((await bloquesDe(page, slug)).find((b) => b.id === id)?.style?.hideOn ?? []), { timeout: 30_000 }).toContain("mobile");
      const g = page.getByRole("button", { name: "Guardar", exact: true });
      if (await g.isEnabled().catch(() => false)) await pulsar(g);
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      const fr2 = await canvasReady(page, 1);
      await cerrarCapas(page);
      await pulsar(fr2.locator(`[data-studio-block="${id}"]`).first(), { position: { x: 12, y: 12 } });
      const fl = page.getByRole("button", { name: /^Opciones de «/ });
      if (!(await ins.isVisible().catch(() => false)) && (await fl.isVisible().catch(() => false))) await pulsar(fl);
      await expect(ins).toBeVisible({ timeout: 20_000 });
      await pulsar(ins.getByRole("tab", { name: "Avanzado", exact: true }));
      const marcado = await ins.getByRole("switch", { name: "Móvil" }).getAttribute("aria-checked");
      ok.p6 = marcado === "true";
      console.log(`[MED] 06 tras guardar y reabrir, interruptor Móvil aria-checked=${marcado}`);
    }
    console.log(`[MED] RESUMEN ${ancho}px ${JSON.stringify(ok)}`);
  } finally {
    if (creada) await dispose(page, slug);
  }
  expect(ok.p6, "ocultar por dispositivo completo (paso 6)").toBe(true);
}

test("Ocultar por dispositivo · 768 px (ratón)", async ({ browser }) => {
  const context = await nuevoContexto(browser, { viewport: { width: 768, height: 900 } });
  try { await recorrido(await context.newPage(), 768, false); } finally { await context.close(); }
});

test("Ocultar por dispositivo · 390 px (toque Pixel 7)", async ({ browser }) => {
  const context = await nuevoContexto(browser, { ...pixel });
  try { await recorrido(await context.newPage(), 390, true); } finally { await context.close(); }
});
