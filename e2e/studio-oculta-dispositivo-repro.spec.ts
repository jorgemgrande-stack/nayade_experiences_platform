/**
 * Reproduce la secuencia EXACTA del paso 11b del recorrido de autonomía (seleccionar → modo profesional → seleccionar de nuevo),
 * midiendo cada instante. Laboratorio; página «qa-e2e-oculta-…» que se borra.
 */
import { test, type Locator, type Page } from "@playwright/test";
import { HAS_ENV, canvasReady, dispose, login, rnd } from "./studio-cierre-helpers";
import { nuevoContexto, anadirBloque, cerrarCapas, crearPaginaUI, inspector, seleccionar, modoProfesional } from "./studio-autonomia-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(200_000);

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

async function repro(page: Page) {
  const slug = `qa-e2e-oculta-${rnd()}`;
  let creada = false;
  try {
    await login(page);
    await crearPaginaUI(page, `QA oculta ${slug}`, slug);
    creada = true;
    const id = await anadirBloque(page, slug, "Botón", /^Botón: /, "button");
    await seleccionar(page, id);
    await inspector(page).getByRole("tab", { name: "Comportamiento" }).click();
    await estado(page, "R1 como el paso 11 (inspector abierto, pestaña Comportamiento)");
    await modoProfesional(page);
    for (const ms of [0, 500]) { if (ms) await page.waitForTimeout(ms); await estado(page, `R2 +${ms} ms tras modoProfesional`); }
    await cerrarCapas(page);
    await estado(page, "R3 tras cerrarCapas() (lo primero que hace seleccionar)");
    const fr = await canvasReady(page, 1);
    await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 12, y: 12 } });
    for (const ms of [0, 300, 1500]) { if (ms) await page.waitForTimeout(ms === 300 ? 300 : 1200); await estado(page, `R4 +${ms} ms tras pulsar el bloque`); }
    console.log(`[MED] R5 inspector visible antes de las alternativas: ${await inspector(page).isVisible().catch(() => false)}`);
    await seleccionar(page, id).then(() => console.log("[MED] R6 seleccionar() de nuevo: OK"), (e) => console.log(`[MED] R6 seleccionar() de nuevo: FALLA ${String(e).slice(0, 160)}`));
    await estado(page, "R7 final");
  } finally {
    if (creada) await dispose(page, slug);
  }
}

test("Repro 11b · 768 px (raton)", async ({ browser }) => {
  const context = await nuevoContexto(browser, { viewport: { width: 768, height: 900 } });
  try { await repro(await context.newPage()); } finally { await context.close(); }
});
