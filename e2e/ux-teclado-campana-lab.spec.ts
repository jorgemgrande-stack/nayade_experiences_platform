/**
 * Teclado en diálogos de confirmación y descarte de notificaciones en la empresa A de LABORATORIO.
 * Solo datos sintéticos del laboratorio (se crea un lead sintético para la campana). NUNCA contra producción.
 *
 *   BASE_URL=… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/ux-teclado-campana-lab.spec.ts
 * (en CI: workflow «Validación visual (bajo demanda)» con spec=e2e/ux-teclado-campana-lab.spec.ts).
 */
import { test, expect, type Page, type Locator } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure" });
test.setTimeout(120_000);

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
async function trpcPost(page: Page, proc: string, input: unknown) {
  return page.evaluate(async ({ proc, input }) => {
    const r = await fetch(`/api/trpc/${proc}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: input }) });
    const j = await r.json().catch(() => null);
    return { status: r.status, error: j?.error?.json?.message as string | undefined };
  }, { proc, input });
}
async function expectFocusTrapped(page: Page, dialog: Locator) {
  const inside = () => dialog.evaluate((d) => d.contains(document.activeElement));
  expect(await inside(), "al abrir, el foco debe estar dentro del diálogo").toBe(true);
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); expect(await inside(), `Tab nº ${i + 1} sacó el foco del diálogo`).toBe(true); }
  for (let i = 0; i < 3; i++) { await page.keyboard.press("Shift+Tab"); expect(await inside(), `Mayús+Tab nº ${i + 1} sacó el foco del diálogo`).toBe(true); }
}

test.describe("Teclado · diálogos de confirmación (laboratorio)", () => {
  test("K1: lead sintético · «Marcar perdido» con teclado: foco dentro, Tab no escapa, Escape cierra sin actuar y devuelve el foco", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    const lost: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST" && /crm\.leads\.markLost/.test(r.url())) lost.push(r.url()); });
    await go(page, "/admin/crm/leads");
    await expect(page.getByText("Solicitud exclusiva A").first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /Ver ficha/ }).first().click();
    const detalle = page.getByRole("dialog").first();
    await expect(detalle).toBeVisible();
    const trigger = page.getByRole("button", { name: /Marcar perdido/ });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("¿Marcar este lead como perdido?");
    await expectFocusTrapped(page, dlg);
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await expect(detalle, "Escape en la confirmación no debe cerrar también la ficha").toBeVisible();
    await expect(trigger, "el foco debe volver al disparador").toBeFocused();
    await page.waitForTimeout(800);
    expect(lost, "Escape no debe llamar a markLost").toEqual([]);
    note("comprobado", "Marcar perdido: foco atrapado, Escape cierra solo la confirmación, no llama a markLost y el foco vuelve a «Marcar perdido»");
    expect(errs, errs.join("|")).toEqual([]);
  });

  test("K2: embudo · eliminar etapa con teclado (si el tablero está disponible)", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    await go(page, "/admin/crm/embudo");
    const configurar = page.getByRole("button", { name: "Configurar etapas" });
    if (!(await configurar.count())) {
      note("limitación", "La empresa A no muestra «Configurar etapas»: diálogo de eliminar etapa no ejercitado");
      test.skip(true, "Embudo sin configuración disponible");
    }
    const removed: string[] = [];
    page.on("request", (r) => { if (/crmFunnel\.removeStage/.test(r.url())) removed.push(r.url()); });
    await configurar.click();
    const lista = page.getByRole("list", { name: "Etapas en orden" });
    await expect(lista).toBeVisible();
    const del = lista.getByRole("button", { name: /^Eliminar la etapa/ });
    let target: Locator | null = null;
    for (let i = 0; i < (await del.count()); i++) if (await del.nth(i).isEnabled()) { target = del.nth(i); break; }
    if (!target) { note("limitación", "Ninguna etapa eliminable por defecto"); test.skip(true, "Sin etapa eliminable"); return; }
    await target.focus();
    await page.keyboard.press("Enter");
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toBeVisible();
    await expectFocusTrapped(page, dlg);
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await page.waitForTimeout(600);
    expect(removed, "Escape no debe eliminar la etapa").toEqual([]);
    note("comprobado", "Eliminar etapa: foco atrapado y Escape cierra sin eliminar");
    expect(errs, errs.join("|")).toEqual([]);
  });
});

test.describe("Campana de notificaciones · descartar (laboratorio)", () => {
  test("B1: un lead sintético nuevo aparece en la campana y se descarta con teclado; no vuelve tras recargar", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    await go(page, "/admin/crm/clientes");
    const name = `Aviso sintético ${Date.now().toString(36)}`;
    const created = await trpcPost(page, "crm.leads.create", { name, email: `aviso-${Date.now().toString(36)}@lab.invalid` });
    if (created.status !== 200) {
      note("limitación", `No se pudo crear el lead sintético (HTTP ${created.status} ${created.error ?? ""}): descarte no ejercitado`);
      test.skip(true, "No se pudo crear la notificación sintética");
    }
    const openBell = async () => {
      await go(page, "/admin/crm/clientes");
      const bell = page.getByRole("button", { name: /^Notificaciones/ }).first();
      await expect(bell).toBeVisible({ timeout: 30_000 });
      await bell.click();
      const pop = page.locator("[data-radix-popper-content-wrapper]").last();
      await expect(pop).toBeVisible();
      await expect.poll(async () => (await pop.innerText()).replace(/\s+/g, " ").length, { timeout: 15_000 }).toBeGreaterThan(20);
      return pop;
    };
    const pop = await openBell();
    const item = pop.getByText(name).first();
    if (!(await item.count())) {
      note("limitación", `La campana no lista leads nuevos en este laboratorio; texto: ${(await pop.innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
      test.skip(true, "El feed no incluye el lead sintético");
    }
    const row = pop.locator("div").filter({ hasText: name, has: page.getByRole("button", { name: /Marcar como visto/ }) }).last();
    const dismiss = row.getByRole("button", { name: /Marcar como visto/ });
    const reqs: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST" && /notifications\.dismiss/.test(r.url())) reqs.push(r.url()); });
    await dismiss.focus();
    await expect(dismiss).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(pop.getByText(name)).toHaveCount(0, { timeout: 15_000 });
    expect(reqs.length, "debe llamar a notifications.dismiss").toBeGreaterThan(0);
    const again = await openBell();
    await expect(again.getByText(name)).toHaveCount(0);
    note("comprobado", "Descartar notificación con teclado: desaparece de la campana y no reaparece tras recargar (persistido)");
    expect(errs, errs.join("|")).toEqual([]);
  });
});

test.describe("Reconfirmación de condiciones (#1521)", () => {
  // NO ALCANZABLE: <ReconfirmTerms> (client/src/components/checkout/ReconfirmTerms.tsx) es presentacional y no está
  // montado en ninguna pantalla; el «reconfirm» lo emite el plano de control (stripe/checkout.ts → 409) y el laboratorio
  // no tiene pasarela ni catálogo publicado. Se deja registrado para que aparezca como «omitido» en el informe.
  test.skip("R1: el cambio de importe/condiciones antes de pagar muestra «Las condiciones han cambiado» (sin cobro)", async () => {
    // Se activará cuando el componente se monte en la contratación (data-testid="reconfirm-terms") y exista catálogo simulado.
  });
});
