/**
 * Soporte COMPLETO en la empresa A de LABORATORIO: incidencia sintética → lista → hilo → respuesta → adjunto sintético →
 * solicitud de retirada (diálogo con motivo) → filtro sin resultados → confirmar resolución (diálogo de confirmación).
 * Solo datos sintéticos del laboratorio. NUNCA contra producción ni empresas reales.
 *
 * REQUISITO: Soporte solo está disponible (`support.available`) si la pila se levantó con el plano de control simulado
 * (LAB_SOPORTE=true en scripts/ci/visual-stack.mts; ver docs/auditoria_ux_panel/PLAN-ESPECS-LABORATORIO-21-12.md).
 * Sin él, las pruebas se OMITEN con un mensaje claro (no fallan). La resolución por «el equipo» se simula con el
 * endpoint de laboratorio que publica stack.json (supportLab.origin); sin él, ese tramo se omite.
 *
 *   BASE_URL=… ADMIN_EMAIL=… ADMIN_PASSWORD=… STACK_INFO_FILE=… pnpm exec playwright test e2e/soporte-lab-completo.spec.ts
 * (en CI: workflow «Validación visual (bajo demanda)» con spec=e2e/soporte-lab-completo.spec.ts).
 */
import fs from "node:fs";
import { test, expect, type Page, type Locator } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure" });
test.setTimeout(180_000);

test.afterEach(async ({ page }, info) => {
  for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 40)} | ${a.type}: ${a.description}`);
  if (info.status !== info.expectedStatus) {
    console.log(`[FALLO] ${info.title.slice(0, 40)} | URL ${page.url()} | texto: ${(await bodyText(page).catch(() => "")).slice(0, 500)}`);
  }
});
const note = (type: string, description: string) => test.info().annotations.push({ type, description });

async function login(page: Page) {
  const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  expect(r.ok(), `login HTTP ${r.status()}`).toBeTruthy();
}
async function go(page: Page, path: string) {
  await page.goto(path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
}
function watchErrors(page: Page) {
  const errs: string[] = [];
  page.on("pageerror", (e) => errs.push(String(e).slice(0, 200)));
  return errs;
}
async function bodyText(page: Page) {
  return (await page.locator("body").innerText()).replace(/\s+/g, " ").trim();
}
/** Origen del lado «equipo» del laboratorio (stack.json → supportLab.origin), o null si la pila no lo publica. */
function teamOrigin(): string | null {
  try {
    const j = JSON.parse(fs.readFileSync(process.env.STACK_INFO_FILE ?? "", "utf8")) as { supportLab?: { origin?: string } };
    return j.supportLab?.origin ?? null;
  } catch {
    return null;
  }
}
async function soporteState(page: Page): Promise<"disponible" | "no-disponible"> {
  await go(page, "/admin/soporte");
  await expect(page.getByRole("heading", { name: "Soporte" }).first()).toBeVisible({ timeout: 30_000 });
  const unavailable = page.getByText(/no est[aá] disponible en esta instalaci[oó]n/);
  const nueva = page.getByRole("button", { name: "Nueva incidencia" });
  await expect(unavailable.or(nueva).first()).toBeVisible({ timeout: 30_000 });
  return (await nueva.count()) ? "disponible" : "no-disponible";
}
/** El foco nunca sale del diálogo con Tab ni con Mayús+Tab. */
async function expectFocusTrapped(page: Page, dialog: Locator) {
  const inside = () => dialog.evaluate((d) => d.contains(document.activeElement));
  expect(await inside(), "al abrir, el foco debe estar dentro del diálogo").toBe(true);
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); expect(await inside(), `Tab nº ${i + 1} sacó el foco del diálogo`).toBe(true); }
  for (let i = 0; i < 3; i++) { await page.keyboard.press("Shift+Tab"); expect(await inside(), `Mayús+Tab nº ${i + 1} sacó el foco del diálogo`).toBe(true); }
}

const TEXTO_RESPUESTA = "Respuesta sintética del laboratorio (soporte completo)";

test.describe("Soporte · recorrido completo (laboratorio con plano de control simulado)", () => {
  test("SL1: crear, listar, abrir hilo, responder, adjuntar, pedir retirada, filtrar sin resultados y confirmar resolución", async ({ page, request }) => {
    const errs = watchErrors(page);
    await login(page);
    if ((await soporteState(page)) === "no-disponible") {
      note("limitación", "support.available=false: la pila no se levantó con LAB_SOPORTE=true (plano de control simulado). Recorrido NO ejecutado.");
      test.skip(true, "Soporte no disponible en este laboratorio: levantar visual-stack con LAB_SOPORTE=true (ver PLAN-ESPECS-LABORATORIO-21-12.md)");
    }
    const subject = `Incidencia sintética ${Date.now().toString(36)}`;

    await test.step("crear la incidencia sintética", async () => {
      await page.getByRole("button", { name: "Nueva incidencia" }).click();
      await page.getByLabel("Asunto").fill(subject);
      await page.getByLabel("Qué ocurre").fill("Texto de prueba automatizada del laboratorio. No es una incidencia real.");
      await page.getByRole("button", { name: "Enviar", exact: true }).click();
      await expect(page).toHaveURL(/\/admin\/soporte\/\d+/, { timeout: 30_000 });
      await expect(page.getByText(subject).first()).toBeVisible({ timeout: 30_000 });
      note("comprobado", "Crear incidencia abre el hilo /admin/soporte/<id> con el asunto");
    });
    const ticketId = Number(/\/admin\/soporte\/(\d+)/.exec(page.url())?.[1]);
    expect(ticketId).toBeGreaterThan(0);

    await test.step("aparece en la lista y se abre desde ella", async () => {
      await go(page, "/admin/soporte");
      const lista = page.getByTestId("soporte-lista");
      await expect(lista.getByText(subject)).toBeVisible({ timeout: 30_000 });
      await lista.getByText(subject).first().click();
      await expect(page).toHaveURL(new RegExp(`/admin/soporte/${ticketId}$`), { timeout: 20_000 });
      await expect(page.getByTestId("soporte-conversacion")).toBeVisible();
      note("comprobado", "La incidencia creada figura en la lista y su fila abre el hilo");
    });

    await test.step("adjuntar un archivo sintético y responder", async () => {
      const input = page.getByTestId("soporte-adjuntar");
      if (!(await input.count())) {
        note("limitación", "Sin servicio de adjuntos en el laboratorio: no se ofrece «Adjuntar archivo»; se responde sin adjunto");
      } else {
        await input.setInputFiles({ name: "nota-sintetica.txt", mimeType: "text/plain", buffer: Buffer.from("Archivo sintético del laboratorio. Sin datos reales.\n") });
        await expect(page.getByText("nota-sintetica.txt").first()).toBeVisible({ timeout: 30_000 });
      }
      await page.locator("#soporte-respuesta").fill(TEXTO_RESPUESTA);
      await page.getByTestId("soporte-enviar-respuesta").click();
      await expect(page.getByText(TEXTO_RESPUESTA).first()).toBeVisible({ timeout: 30_000 });
      note("comprobado", `Responder añade el mensaje al historial${(await input.count()) ? " con el adjunto sintético" : ""}`);
    });

    await test.step("solicitud de retirada: Escape cierra y devuelve el foco; motivo corto no se envía; motivo válido sí", async () => {
      const trigger = page.getByTestId("solicitar-retirada").first();
      if (!(await trigger.count())) {
        note("no comprobado", "No hay adjunto retirable en el hilo (sin adjuntos o análisis pendiente): diálogo de retirada no ejercitado");
        return;
      }
      await trigger.click();
      const dlg = page.getByRole("dialog", { name: "Retirar documento" });
      await expect(dlg).toBeVisible();
      await expectFocusTrapped(page, dlg);
      await page.keyboard.press("Escape");
      await expect(dlg).toHaveCount(0);
      await expect(trigger, "tras Escape el foco debe volver al disparador").toBeFocused();
      const posts: string[] = [];
      page.on("request", (r) => { if (r.method() === "POST" && /support\.requestFileWithdrawal/.test(r.url())) posts.push(r.url()); });
      await trigger.click();
      await dlg.getByTestId("soporte-retirada-motivo").fill("no");
      await expect(dlg.getByTestId("soporte-retirada-enviar")).toBeDisabled();
      await dlg.getByTestId("soporte-retirada-motivo").fill("Lo envié por error (prueba sintética)");
      await expect(dlg.getByTestId("soporte-retirada-enviar")).toBeEnabled();
      expect(posts, "no debe enviarse nada antes de confirmar").toEqual([]);
      await dlg.getByTestId("soporte-retirada-enviar").click();
      await expect(dlg).toHaveCount(0);
      await expect(page.getByTestId("archivo-solicitud")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId("solicitar-retirada")).toHaveCount(0);
      note("comprobado", "Retirada: Escape cierra y devuelve el foco, Tab no escapa, motivo corto deshabilita «Enviar solicitud», motivo válido registra la solicitud y oculta el botón");
    });

    await test.step("filtro sin coincidencias: solo «sin resultados»; limpiar recupera la lista", async () => {
      await go(page, "/admin/soporte");
      await expect(page.getByTestId("soporte-lista")).toBeVisible({ timeout: 30_000 });
      await page.getByTestId("soporte-buscar").fill("zzz-no-existe-123");
      await expect(page.getByTestId("soporte-sin-resultados")).toBeVisible();
      await expect(page.getByText(/No tienes incidencias/)).toHaveCount(0);
      await expect(page.getByTestId("soporte-lista")).toHaveCount(0);
      await page.getByRole("button", { name: /Limpiar|quitar/i }).first().click();
      await expect(page.getByTestId("soporte-lista")).toBeVisible();
      note("comprobado", "Filtro sin coincidencias: solo «sin resultados»; limpiar filtros recupera la lista");
    });

    const team = teamOrigin();
    if (!team) {
      note("limitación", "stack.json no publica supportLab.origin: no se puede simular la resolución del equipo; confirmación de resolución NO ejercitada");
      expect(errs, errs.join("|")).toEqual([]);
      return;
    }

    await test.step("el equipo responde y resuelve (endpoint de laboratorio) y la empresa confirma con diálogo", async () => {
      const r1 = await request.post(`${team}/lab/tickets/${ticketId}/team-reply`, { data: { text: "Respuesta sintética del equipo" } });
      expect(r1.ok(), `team-reply HTTP ${r1.status()}`).toBeTruthy();
      const r2 = await request.post(`${team}/lab/tickets/${ticketId}/resolve`, { data: {} });
      expect(r2.ok(), `resolve HTTP ${r2.status()}`).toBeTruthy();
      await go(page, `/admin/soporte/${ticketId}`);
      await expect(page.getByText("Respuesta sintética del equipo").first()).toBeVisible({ timeout: 30_000 });
      const confirmar = page.getByTestId("soporte-confirmar");
      await expect(confirmar).toBeVisible({ timeout: 30_000 });
      const posts: string[] = [];
      page.on("request", (r) => { if (r.method() === "POST" && /support\.confirmResolution/.test(r.url())) posts.push(r.url()); });
      // Cancelar con Escape: no confirma y el foco vuelve al botón
      await confirmar.click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText("la incidencia se cerrará");
      await expectFocusTrapped(page, dlg);
      await page.keyboard.press("Escape");
      await expect(dlg).toHaveCount(0);
      await expect(confirmar, "tras Escape el foco debe volver a «Sí, está resuelto»").toBeFocused();
      await page.waitForTimeout(600);
      expect(posts, "Escape no debe confirmar la resolución").toEqual([]);
      // Cancelar con el botón
      await confirmar.click();
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      await expect(dlg).toHaveCount(0);
      expect(posts).toEqual([]);
      // Confirmar
      await confirmar.click();
      await dlg.getByRole("button", { name: "Sí, está resuelto" }).click();
      await expect(page.getByTestId("soporte-confirmada")).toBeVisible({ timeout: 30_000 });
      note("comprobado", "Confirmar resolución: el diálogo atrapa el foco, Escape y Cancelar no confirman, «Sí, está resuelto» muestra la confirmación");
    });
    expect(errs, errs.join("|")).toEqual([]);
  });
});
