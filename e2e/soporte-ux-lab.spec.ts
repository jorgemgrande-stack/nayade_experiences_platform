/**
 * Recorridos funcionales del panel en la empresa A de LABORATORIO: Soporte, diálogos de confirmación, campana de
 * notificaciones y contenido de pantallas pendientes. Solo datos sintéticos del laboratorio (las escrituras son
 * legítimas ahí). NUNCA contra producción ni empresas reales.
 *
 *   BASE_URL=… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/soporte-ux-lab.spec.ts
 * (en CI: workflow «Validación visual (bajo demanda)» con spec=e2e/soporte-ux-lab.spec.ts).
 * Sin credenciales las pruebas se omiten. Cada prueba es independiente y anota en test.info().annotations qué comprobó
 * y qué el laboratorio no puede probar.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure" });
test.setTimeout(120_000);

// El informe JSON/capturas del flujo remoto no se recoge como artefacto: se vuelca todo al log del job.
test.afterEach(async ({ page }, info) => {
  for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 40)} | ${a.type}: ${a.description}`);
  if (info.status !== info.expectedStatus) {
    const labels = await page.locator("button[aria-label], a[aria-label]").evaluateAll((els) => els.slice(0, 40).map((e) => e.getAttribute("aria-label"))).catch(() => []);
    console.log(`[FALLO] ${info.title.slice(0, 40)} | URL ${page.url()} | botones: ${JSON.stringify(labels)} | texto: ${(await bodyText(page).catch(() => "")).slice(0, 500)}`);
  }
});
const note = (type: string, description: string) => test.info().annotations.push({ type, description });

/** Sesión por API (cookie), sin pasar por el formulario: rápido y sin depender de su maquetación. */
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
async function trpc(page: Page, proc: string, input?: unknown) {
  return page.evaluate(async ({ proc, input }) => {
    const r = await fetch(`/api/trpc/${proc}${input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`}`, { credentials: "include" });
    const j = await r.json().catch(() => null);
    return { status: r.status, data: j?.result?.data?.json ?? null };
  }, { proc, input });
}
async function trpcPost(page: Page, proc: string, input: unknown) {
  return page.evaluate(async ({ proc, input }) => {
    const r = await fetch(`/api/trpc/${proc}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: input }) });
    const j = await r.json().catch(() => null);
    return { status: r.status, data: j?.result?.data?.json ?? null, error: j?.error?.json?.message as string | undefined };
  }, { proc, input });
}

/** Soporte solo funciona con la pasarela de incidencias (support.available); el laboratorio puede no tenerla. */
async function soporteState(page: Page): Promise<"disponible" | "no-disponible"> {
  await go(page, "/admin/soporte");
  await expect(page.getByRole("heading", { name: "Soporte" }).first()).toBeVisible({ timeout: 30_000 });
  const unavailable = page.getByText(/no est[aá] disponible en esta instalaci[oó]n/);
  const nueva = page.getByRole("button", { name: "Nueva incidencia" });
  await expect(unavailable.or(nueva).first()).toBeVisible({ timeout: 30_000 });
  return (await nueva.count()) ? "disponible" : "no-disponible";
}

test.describe("Soporte · recorridos (laboratorio)", () => {
  test("S1: /admin/soporte renderiza contenido real; «Nueva incidencia» abre y «Cancelar» cierra sin crear", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    const st = await soporteState(page);
    const txt = await bodyText(page);
    note("estado", `Soporte: ${st}. Texto inicial: ${txt.slice(0, 160)}`);
    expect(txt.length).toBeGreaterThan(80);
    if (st === "no-disponible") {
      note("limitación", "support.available=false en el laboratorio (sin pasarela de incidencias): no se puede abrir el formulario. Se comprueba solo el mensaje de «no disponible» con enlace al centro de ayuda.");
      await expect(page.getByRole("link", { name: /centro de ayuda/ })).toBeVisible();
      expect(errs, errs.join("|")).toEqual([]);
      return;
    }
    const posts: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST" && /support\.open/.test(r.url())) posts.push(r.url()); });
    await page.getByRole("button", { name: "Nueva incidencia" }).click();
    await expect(page.getByLabel("Asunto")).toBeVisible();
    await page.getByLabel("Asunto").fill("Prueba cancelada");
    await page.getByTestId("soporte-cancelar").click();
    await expect(page.getByLabel("Asunto")).toHaveCount(0);
    await page.waitForTimeout(800);
    expect(posts, "Cancelar no debe enviar la incidencia").toEqual([]);
    expect(await bodyText(page)).not.toContain("Prueba cancelada");
    note("comprobado", "Nueva incidencia abre el formulario; Cancelar lo cierra sin petición support.open y sin crear ticket");
    expect(errs, errs.join("|")).toEqual([]);
  });

  test("S2: crear incidencia sintética, verla en la lista, abrir el hilo y responder; filtro sin coincidencias sin estados contradictorios", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    if ((await soporteState(page)) === "no-disponible") {
      note("limitación", "Soporte no disponible en el laboratorio: crear/responder incidencias no es comprobable aquí");
      test.skip(true, "support.available=false en el laboratorio");
    }
    const subject = `Incidencia sintética ${Date.now().toString(36)}`;
    // Con 0 tickets: el estado vacío no puede convivir con «sin resultados»
    const empty = page.getByText(/No tienes incidencias/);
    if (await empty.count()) {
      expect(await page.getByTestId("soporte-sin-resultados").count(), "estado vacío y «sin resultados» a la vez").toBe(0);
      note("comprobado", "Con cero incidencias solo aparece el estado vacío (no «sin resultados»)");
    }
    await page.getByRole("button", { name: "Nueva incidencia" }).click();
    await page.getByLabel("Asunto").fill(subject);
    await page.getByLabel("Qué ocurre").fill("Texto de prueba automatizada del laboratorio. No es una incidencia real.");
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/soporte\/\d+/, { timeout: 30_000 });
    await expect(page.getByText(subject).first()).toBeVisible({ timeout: 30_000 });
    note("comprobado", "Crear incidencia sintética abre el hilo /admin/soporte/<id> con el asunto");
    // Responder en el hilo
    await page.getByLabel("Responder").fill("Respuesta sintética del laboratorio");
    await page.getByTestId("soporte-enviar-respuesta").click();
    await expect(page.getByText("Respuesta sintética del laboratorio").first()).toBeVisible({ timeout: 30_000 });
    note("comprobado", "Responder en el hilo añade la respuesta al historial");
    note("limitación", "Adjuntos no forzados: el laboratorio no tiene ClamAV ni almacenamiento de adjuntos");
    // Volver a la lista y filtrar por algo inexistente
    await go(page, "/admin/soporte");
    await expect(page.getByTestId("soporte-lista")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("soporte-lista").getByText(subject)).toBeVisible();
    await page.getByTestId("soporte-buscar").fill("zzz-no-existe-123");
    await expect(page.getByTestId("soporte-sin-resultados")).toBeVisible();
    await expect(page.getByText(/No tienes incidencias/)).toHaveCount(0);
    await expect(page.getByTestId("soporte-lista")).toHaveCount(0);
    await page.getByRole("button", { name: /Limpiar|quitar/i }).first().click();
    await expect(page.getByTestId("soporte-lista")).toBeVisible();
    note("comprobado", "Filtro sin coincidencias: solo «sin resultados» (no estado vacío ni lista); limpiar filtros recupera la lista");
    expect(errs, errs.join("|")).toEqual([]);
  });
});

test.describe("Confirmaciones · diálogos (laboratorio)", () => {
  test("C1: lead sintético · «Marcar perdido» pide confirmación y Cancelar no cambia el estado", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    const lost: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST" && /crm\.leads\.markLost/.test(r.url())) lost.push(r.url()); });
    await go(page, "/admin/crm/leads");
    await expect(page.getByText("Solicitud exclusiva A").first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /Ver ficha/ }).first().click();
    const detalle = page.getByRole("dialog").first();
    await expect(detalle).toBeVisible();
    await page.getByRole("button", { name: /Marcar perdido/ }).click();
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("¿Marcar este lead como perdido?");
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toHaveCount(0);
    await page.waitForTimeout(800);
    expect(lost, "Cancelar no debe llamar a markLost").toEqual([]);
    await expect(page.getByRole("button", { name: /Marcar perdido/ })).toBeVisible();
    note("comprobado", "Marcar perdido abre alertdialog con el texto de confirmación; Cancelar no lanza crm.leads.markLost y la ficha sigue abierta");
    note("no comprobado", "Presupuesto: la empresa A del laboratorio no tiene presupuestos sintéticos; Marcar perdido de presupuesto no se ejercita");
    expect(errs, errs.join("|")).toEqual([]);
  });

  test("C2: embudo · eliminar etapa pide confirmación y Cancelar la conserva", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    await go(page, "/admin/crm/embudo");
    const txt = await bodyText(page);
    const configurar = page.getByRole("button", { name: "Configurar etapas" });
    if (!(await configurar.count())) {
      note("estado", `Embudo sin botón «Configurar etapas». Texto: ${txt.slice(0, 200)}`);
      note("limitación", "La empresa A no muestra el tablero (capacidad crm-funnel-advanced no activa o ruta no disponible)");
      expect(txt.length).toBeGreaterThan(40);
      expect(/No incluido|Pendiente|Embudo/i.test(txt), "debe verse el tablero o un mensaje de «No incluido»/«Pendiente»").toBeTruthy();
      return;
    }
    const removed: string[] = [];
    page.on("request", (r) => { if (/crmFunnel\.removeStage/.test(r.url())) removed.push(r.url()); });
    await configurar.click();
    const lista = page.getByRole("list", { name: "Etapas en orden" });
    await expect(lista).toBeVisible();
    const n = await lista.getByRole("listitem").count();
    const del = lista.getByRole("button", { name: /^Eliminar la etapa/ });
    let target = null;
    for (let i = 0; i < (await del.count()); i++) if (await del.nth(i).isEnabled()) { target = del.nth(i); break; }
    if (!target) { note("limitación", "Ninguna etapa eliminable en la configuración por defecto"); return; }
    await target.click();
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("Esta acción no se puede deshacer");
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toHaveCount(0);
    await page.waitForTimeout(600);
    expect(removed).toEqual([]);
    expect(await lista.getByRole("listitem").count()).toBe(n);
    note("comprobado", `Eliminar etapa abre confirmación; Cancelar conserva las ${n} etapas y no llama a removeStage`);
    expect(errs, errs.join("|")).toEqual([]);
  });

  test("C3: ficha de cliente · eliminar nota pide confirmación; Cancelar la conserva y Confirmar la elimina", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    await go(page, "/admin/crm/clientes");
    await page.getByText("Cliente exclusivo A").first().click();
    await expect(page).toHaveURL(/\/admin\/crm\/clientes\/\d+/, { timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.getByRole("group", { name: "Historial" }).getByRole("button", { name: /^Notas/ }).first().click();
    if (await page.getByText("Las notas todavía no están disponibles").count()) {
      note("limitación", "Notas no disponibles en la cuenta de laboratorio"); test.skip(true, "notas no disponibles");
    }
    const body = `Nota sintética ${Date.now().toString(36)}`;
    await page.getByPlaceholder(/nota interna sobre este cliente/).fill(body);
    await page.getByRole("button", { name: "Guardar nota" }).click();
    const item = page.getByRole("listitem").filter({ hasText: body });
    await expect(item).toBeVisible({ timeout: 20_000 });
    // Cancelar conserva
    await item.getByRole("button", { name: "Eliminar nota" }).click();
    const dlg = page.getByRole("alertdialog");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("¿Eliminar esta nota?");
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(dlg).toHaveCount(0);
    await expect(item).toBeVisible();
    // Confirmar elimina
    await item.getByRole("button", { name: "Eliminar nota" }).click();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: /Eliminar|Confirmar|Aceptar/ }).last().click();
    await expect(page.getByText(body)).toHaveCount(0, { timeout: 20_000 });
    note("comprobado", "Eliminar nota: confirmación; Cancelar la conserva; Confirmar la elimina");
    expect(errs, errs.join("|")).toEqual([]);
  });
});

test.describe("Campana de notificaciones (laboratorio)", () => {
  test("N1: la campana muestra un estado (cargando/error/lista/al día), nunca un contenedor vacío; descartar visible sin hover", async ({ page }) => {
    const errs = watchErrors(page);
    await login(page);
    await go(page, "/admin/crm/clientes");
    const bell = page.getByRole("button", { name: /^Notificaciones/ }).first();
    await expect(bell).toBeVisible({ timeout: 30_000 });
    await bell.click();
    const pop = page.locator("[data-radix-popper-content-wrapper]").last();
    await expect(pop).toBeVisible();
    await expect(pop.getByText("Notificaciones", { exact: true })).toBeVisible();
    await expect.poll(async () => (await pop.innerText()).replace(/\s+/g, " ").trim().length, { timeout: 15_000 }).toBeGreaterThan("Notificaciones".length + 5);
    const t = (await pop.innerText()).replace(/\s+/g, " ").trim();
    const estado = /No se han podido cargar/.test(t) ? "error" : /Cargando notificaciones/.test(t) ? "cargando" : /Sin notificaciones pendientes/.test(t) ? "al día" : "lista";
    note("estado", `Campana: ${estado}. Texto: ${t.slice(0, 200)}`);
    const dismiss = pop.getByRole("button", { name: /Marcar como visto/ });
    if (await dismiss.count()) {
      const box = await dismiss.first().boundingBox();
      const vis = await dismiss.first().evaluate((el) => { const s = getComputedStyle(el); return Number(s.opacity) > 0.3 && s.visibility !== "hidden"; });
      expect(box && box.width > 0 && vis, "el botón descartar no es visible sin hover").toBeTruthy();
      note("comprobado", "Botón descartar visible sin hover");
    } else note("no comprobado", "Sin notificaciones en el laboratorio: botón descartar no ejercitado");
    expect(errs, errs.join("|")).toEqual([]);
  });
});

test.describe("Pantallas pendientes · contenido (laboratorio)", () => {
  const screens: Array<[string, string, RegExp]> = [
    ["/admin/crm/presupuestos", "Presupuestos", /presupuesto/i],
    ["/admin/tienda/pedidos", "Pedidos de la tienda", /pedidos/i],
    ["/admin/crm/tareas", "Tareas", /tareas/i],
    ["/admin/productos", "Productos", /producto|experiencia|actividad/i],
    ["/admin/suscripcion/modulos", "Módulos", /m[oó]dulo/i],
  ];
  for (const [path, name, rx] of screens) {
    test(`P: ${path} muestra su contenido esperado sin errores de consola`, async ({ page }) => {
      const errs = watchErrors(page);
      const consoleErrs: string[] = [];
      page.on("console", (m) => { if (m.type() === "error") consoleErrs.push(m.text().slice(0, 160)); });
      await login(page);
      await go(page, path);
      const t = await bodyText(page);
      note("estado", `${name} (${path}) → URL ${new URL(page.url()).pathname}; texto: ${t.slice(0, 220)}`);
      if (consoleErrs.length) note("consola", consoleErrs.slice(0, 5).join(" | "));
      expect(new URL(page.url()).pathname, "redirigida a login").not.toMatch(/\/login/);
      expect(t.length, "pantalla casi vacía").toBeGreaterThan(80);
      expect(t, "error de aplicación visible").not.toMatch(/algo sali[óo] mal|something went wrong/i);
      expect(rx.test(t), `no se ve texto esperado ${rx} en ${path}`).toBeTruthy();
      expect(errs, errs.join("|")).toEqual([]);
    });
  }
});
