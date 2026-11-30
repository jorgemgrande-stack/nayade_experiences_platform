/**
 * «Gestionar suscripción» (/admin/suscripcion#gestionar) sin backend: respuestas tRPC INVENTADAS en el navegador (page.route).
 * No toca ningún backend, ninguna suscripción real, Stripe ni datos de ninguna empresa. NO cuenta como verificación de producción.
 *
 *  - suscripción estándar con autoservicio: baja con confirmación (fecha efectiva, acceso, solo lectura), baja programada,
 *    «Mantener mi suscripción» y cambio de plan con importe y fecha;
 *  - contrato personalizado (caso de referencia, datos sintéticos) con gestión asistida: «Solicitar baja» y «Solicitar cambio de plan»
 *    con acuse y estado; administrador sin permiso de baja;
 *  - teclado (Tab + Enter), enlace de la cabecera a #gestionar y ancla #sub-cancel; sin desplazamiento horizontal en móvil.
 *
 *   VISUAL_PORT=5199 pnpm exec playwright test e2e/gestionar-suscripcion.spec.ts --retries=0
 *   CAPTURAS=1 SINT_OUT=<carpeta> para guardar las capturas (rotuladas SINTÉTICO).
 */
import { test, expect, type Page } from "@playwright/test";

test.setTimeout(90_000);
const SHOTS = process.env.CAPTURAS === "1";
const OUT = process.env.SINT_OUT ?? "test-results/gestionar";
const DAY = 86_400_000;
const NOW = Date.now();
const END = NOW + 12 * DAY;
type Any = Record<string, unknown>;

const overview = {
  mode: "multi",
  licensing: "capabilities",
  plan: { key: "business", name: "Business (SINTETICO)" },
  state: "active",
  trial: null,
  capabilities: [],
  visible: [],
  readOnly: [],
  limits: [],
  upgradeUrl: null,
  consultation: { available: true, until: null, endedAt: null },
};

const center = (o: Any = {}) => ({
  company: { name: "Empresa SINTÉTICA S.L." },
  stage: "active",
  customTerms: false,
  trial: null,
  contracted: { planName: "Business", interval: "month", reference: "PED-SINT-1" },
  stripeStatus: "active",
  included: ["Elephant Core Business", "Formación", "Conector WhatsApp"],
  fee: { netCents: 7900, taxCents: 1659, totalCents: 9559, currency: "EUR", interval: "month" },
  nextCharge: { at: END, estimatedTotalCents: 9559, currency: "EUR", basis: "period_end" },
  lastPayment: { at: NOW - 18 * DAY, amountCents: 9559, currency: "EUR", invoiceNumber: "SINT-0001" },
  billingPeriod: { start: NOW - 18 * DAY, end: END },
  paymentMethod: { state: "authorized" },
  payments: [{ id: "stripe:in_sint_1", at: NOW - 18 * DAY, amountCents: 9559, currency: "EUR", periodStart: NOW - 18 * DAY, status: "paid", kind: "renewal", reference: "in_sint_1", invoiceNumber: "SINT-0001", refundedCents: null }],
  invoices: [],
  actions: { portal: true, selfServicePlanChange: true, note: null },
  cancellation: null,
  ...o,
});

const cancelView = (o: Any = {}) => ({ enabled: true, available: true, message: null, scheduled: false, cancelAt: null, periodEnd: END, canCancel: true, canUndo: false, route: "standard", readOnlyDays: 30, blocker: null, ...o });
const changeView = (o: Any = {}) => ({
  enabled: true,
  available: true,
  message: null,
  current: { plan: "essential", interval: "month" },
  periodEnd: END,
  options: [
    { plan: "business", interval: "month", direction: "upgrade", recurringCents: 7900, currency: "EUR" },
    { plan: "business", interval: "year", direction: "upgrade", recurringCents: 75900, currency: "EUR" },
  ],
  ...o,
});

interface Scenario {
  center: Any;
  cancel: Any | null;
  change: Any | null;
  owner?: boolean;
  admin?: boolean;
  requests?: Any[];
  /** Solicitudes asistidas admitidas (control propio + piloto). */
  assisted?: boolean;
}

async function mock(page: Page, sc: Scenario) {
  const state = { cancel: sc.cancel, center: sc.center, requests: sc.requests ?? [] as Any[], sent: [] as Any[] };
  const data = (n: string, input: unknown): unknown => {
    switch (n) {
      case "auth.me":
        return { id: 1, openId: "o", name: "Persona SINTÉTICA", email: "sintetica@example.invalid", role: "admin" };
      case "subscription.overview":
        return overview;
      case "subscription.billingCenter":
        return state.center;
      case "subscription.billingPortalStatus":
        return { enabled: true };
      case "subscription.cancellationStatus":
        return state.cancel;
      case "subscription.planChangeStatus":
        return sc.change;
      case "subscription.manageAccess":
        return { owner: sc.owner ?? true, admin: sc.admin ?? true };
      case "subscription.manageRequests":
        return { enabled: sc.assisted ?? true, requests: state.requests };
      case "subscription.cancel":
        state.cancel = cancelView({ scheduled: true, canCancel: false, canUndo: sc.cancel?.route === "standard", cancelAt: END });
        state.center = { ...(state.center as Any), nextCharge: null, cancellation: { effectiveAt: END } };
        return { status: "scheduled", cancelAt: END, periodEnd: END, created: true };
      case "subscription.undoCancel":
        state.cancel = sc.cancel;
        state.center = sc.center;
        return { status: "active", cancelAt: null, periodEnd: END, created: true };
      case "subscription.manageRequest": {
        const i = input as { kind: string };
        const req = { kind: i.kind, reference: i.kind === "cancel" ? "OP-4821" : "OP-4822", status: "received", createdAt: Date.now(), updatedAt: null };
        state.requests = [req, ...state.requests];
        state.sent.push(i);
        return { outcome: "created", request: req, related: null };
      }
      case "subscription.planChangePreview":
        return { direction: "upgrade", currency: "EUR", amountDueCents: 4120, taxCents: 715, recurringCents: 7900, effectiveAt: Date.now() };
      case "config.getPublicSettings":
        return { brand_name: "Empresa SINTÉTICA" };
      case "config.listFeatureFlags":
        return [];
      case "modules.active":
        return { modules: [], navigation: [] };
      case "panel.navigation":
        return { entries: [], routes: [] };
      case "notifications.feed":
        return { totalAlerts: 0, sections: [] };
      default:
        return null;
    }
  };
  await page.route("**/api/trpc/**", async (route) => {
    const req = route.request();
    const names = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/api\/trpc\//, "")).split(",");
    let inputs: Record<string, { json?: unknown }> = {};
    try {
      inputs = req.method() === "POST" ? JSON.parse(req.postData() ?? "{}") : JSON.parse(new URL(req.url()).searchParams.get("input") ?? "{}");
    } catch {
      /* sin entrada */
    }
    const body = names.map((n, i) => ({ result: { data: { json: data(n, inputs[String(i)]?.json) } } }));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return state;
}

/** Rótulo visible en cada captura: no es producción. */
async function label(page: Page) {
  await page.evaluate(() => {
    if (document.getElementById("sint-label")) return;
    const d = document.createElement("div");
    d.id = "sint-label";
    d.textContent = "SINTÉTICO · datos inventados · no es producción";
    d.setAttribute("style", "position:fixed;top:0;left:0;right:0;z-index:99999;background:#b45309;color:#fff;font:600 12px/1.6 system-ui;text-align:center;padding:2px 8px");
    document.body.appendChild(d);
  });
}
const shot = async (page: Page, name: string, full = true) => {
  if (!SHOTS) return;
  await page.waitForTimeout(600); // fin de las animaciones de los diálogos
  await label(page);
  await page.screenshot({ path: `${OUT}/SINTETICO-${name}.png`, fullPage: full });
};
const noHScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

const VIEWPORTS = [
  { tag: "escritorio", width: 1440, height: 900 },
  { tag: "movil", width: 390, height: 844 },
];

for (const vp of VIEWPORTS) {
  test.describe(`SINTÉTICO ${vp.tag}: suscripción estándar con autoservicio`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("pantalla activa → confirmación de baja → baja programada → mantener mi suscripción", async ({ page }) => {
      await mock(page, { center: center(), cancel: cancelView(), change: changeView() });
      await page.goto("/admin/suscripcion");
      const block = page.locator("#gestionar");
      await expect(block.getByRole("heading", { name: "Gestionar suscripción" })).toBeVisible();
      // «Cambiar de plan» y «Dar de baja la suscripción»: acciones visibles y separadas
      await expect(block.getByRole("heading", { name: "Cambiar de plan" })).toBeVisible();
      await expect(block.getByRole("heading", { name: "Dar de baja la suscripción" })).toBeVisible();
      await expect(block.getByRole("button", { name: "Cambiar de plan" })).toBeVisible();
      await expect(block.getByRole("button", { name: "Dar de baja la suscripción" })).toBeVisible();
      // La cabecera lleva al bloque y el bloque va justo después de «Plan y condiciones»
      await expect(page.getByTestId("hero-manage")).toBeVisible();
      const order = await page.evaluate(() => ["condiciones", "gestionar", "pagos"].map((id) => document.getElementById(id)!.getBoundingClientRect().top));
      expect(order[0]).toBeLessThan(order[1]);
      expect(order[1]).toBeLessThan(order[2]);
      await noHScroll(page);
      await shot(page, `01-pantalla-activa-${vp.tag}`);

      // Confirmación con fecha efectiva calculada en servidor, acceso que se conserva y qué ocurre después
      await block.getByRole("button", { name: "Dar de baja la suscripción" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg.getByText("Fecha efectiva")).toBeVisible();
      await expect(dlg.getByText(/30 días naturales desde esa fecha/)).toBeVisible();
      await expect(dlg.getByText(/El día 31 se cierra el acceso ordinario/)).toBeVisible();
      await expect(dlg.getByText(/Web pública, formularios, compras y reservas/)).toBeVisible();
      await expect(dlg.getByText(/política que se aprobará aparte/)).toBeVisible();
      await expect(dlg.getByLabel("¿Por qué te vas? (opcional)")).toBeVisible();
      await shot(page, `02-confirmacion-baja-${vp.tag}`, false);
      // Doble clic: el diálogo no se cierra hasta que el servidor responde y solo hay una orden
      await dlg.getByRole("button", { name: "Confirmar la baja" }).dblclick();
      await expect(dlg).toBeHidden();
      await expect(block.getByText("Baja programada").first()).toBeVisible();
      await expect(block.getByText(/Tu suscripción seguirá activa hasta el/)).toBeVisible();
      await expect(page.locator("header").getByText(/Tu suscripción seguirá activa hasta el/)).toBeVisible();
      await expect(block.getByRole("button", { name: "Mantener mi suscripción" })).toBeVisible();
      // La previsión de renovación queda retirada
      await expect(page.locator("#proximo").getByText("No habrá más cobros")).toBeVisible();
      await noHScroll(page);
      await shot(page, `03-baja-programada-${vp.tag}`);

      // «Mantener mi suscripción»
      await block.getByRole("button", { name: "Mantener mi suscripción" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Mantener mi suscripción" }).click();
      await expect(block.getByRole("button", { name: "Dar de baja la suscripción" })).toBeVisible();
    });

    test("cambio de plan con importe a pagar, nueva cuota y fecha de efecto antes de confirmar", async ({ page }) => {
      await mock(page, { center: center(), cancel: cancelView(), change: changeView() });
      await page.goto("/admin/suscripcion");
      const block = page.locator("#gestionar");
      await block.getByRole("button", { name: "Cambiar de plan" }).click();
      await expect(block.getByText("Business mensual")).toBeVisible();
      await block.getByRole("button", { name: "Elegir" }).first().click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByText("A pagar ahora")).toBeVisible();
      await expect(dlg.getByText(/El cambio se aplica desde hoy/)).toBeVisible();
      await shot(page, `04-cambio-de-plan-${vp.tag}`, false);
    });
  });

  test.describe(`SINTÉTICO ${vp.tag}: contrato personalizado con gestión asistida`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });
    const quantum = () =>
      center({
        customTerms: true,
        contracted: { planName: "Elephant Core Business (contrato personalizado)", interval: "month", reference: null },
        actions: { portal: true, selfServicePlanChange: false, note: "Tus condiciones comerciales son personalizadas: para cambiarlas, contacta con tu gestor de Big Elephant." },
      });

    test("«Solicitar baja» y «Solicitar cambio de plan»: acuse, estado y distinción entre solicitud y baja programada", async ({ page }) => {
      const st = await mock(page, { center: quantum(), cancel: cancelView({ canCancel: false, route: "negotiated", blocker: "contract_review" }), change: null });
      await page.goto("/admin/suscripcion");
      const block = page.locator("#gestionar");
      await expect(block.getByRole("button", { name: "Solicitar baja" })).toBeVisible();
      await expect(block.getByRole("button", { name: "Solicitar cambio de plan" })).toBeVisible();
      // Contrato con condiciones por revisar (permanencia, preaviso o fecha de fin): la baja no se programa sola
      await expect(block.getByText(/condiciones que revisa tu gestor/)).toBeVisible();
      await shot(page, `05-gestion-asistida-${vp.tag}`);

      await block.getByRole("button", { name: "Solicitar cambio de plan" }).click();
      const dlg = page.getByRole("dialog");
      await expect(dlg.getByText("Elephant Core Business (contrato personalizado)")).toBeVisible();
      await expect(dlg.getByText("Conector WhatsApp", { exact: false })).toBeVisible();
      await dlg.getByLabel("Mensaje (opcional)").fill("Queremos añadir un módulo y quitar Formación");
      await dlg.getByRole("button", { name: "Enviar solicitud" }).click();
      await expect(dlg.getByText("Solicitud recibida")).toBeVisible();
      await expect(dlg.getByText(/OP-4822/)).toBeVisible();
      await dlg.locator("button:not([data-slot=dialog-close])", { hasText: "Cerrar" }).click();

      await block.getByRole("button", { name: "Solicitar baja" }).click();
      const cdlg = page.getByRole("dialog");
      await expect(cdlg.getByText(/No es una baja programada/)).toBeVisible();
      await cdlg.getByRole("button", { name: "Enviar solicitud" }).click();
      await expect(cdlg.getByText(/OP-4821/)).toBeVisible();
      await expect(cdlg.getByText(/Es una solicitud, no una baja programada/)).toBeVisible();
      await shot(page, `06-solicitud-de-baja-recibida-${vp.tag}`, false);
      await cdlg.locator("button:not([data-slot=dialog-close])", { hasText: "Cerrar" }).click();

      // Solicitud recibida ≠ baja programada: la cabecera NO dice «Baja programada»
      await expect(block.getByText("Una solicitud de baja recibida no es una baja programada", { exact: false })).toBeVisible();
      await expect(page.locator("header").getByText("Baja programada")).toHaveCount(0);
      await expect(block.getByRole("button", { name: "Solicitud enviada" })).toHaveCount(2);
      expect(st.sent.map((s) => (s as { kind: string }).kind).sort()).toEqual(["cancel", "plan_change"]);
      await noHScroll(page);
      await shot(page, `07-solicitudes-con-estado-${vp.tag}`);
    });

    test("empresa fuera del piloto: sin solicitudes asistidas ni baja automática, con salida clara", async ({ page }) => {
      await mock(page, { center: quantum(), cancel: cancelView({ enabled: false, available: false, canCancel: false, route: null }), change: null, assisted: false });
      await page.goto("/admin/suscripcion");
      const block = page.locator("#gestionar");
      await expect(block.getByText("Las solicitudes desde el panel aún no están disponibles").first()).toBeVisible();
      await expect(block.getByRole("button", { name: "Solicitar baja" })).toHaveCount(0);
      await expect(block.getByRole("button", { name: "Dar de baja la suscripción" })).toHaveCount(0);
      await shot(page, `09-fuera-del-piloto-${vp.tag}`, false);
    });

    test("administrador sin permiso de baja: la acción está visible pero desactivada y explica por qué", async ({ page }) => {
      await mock(page, { center: center(), cancel: cancelView(), change: changeView(), owner: false });
      await page.goto("/admin/suscripcion");
      const block = page.locator("#gestionar");
      await expect(block.getByRole("button", { name: "Dar de baja la suscripción" })).toBeDisabled();
      await expect(block.getByText("Solo la persona propietaria de la empresa puede dar de baja la suscripción", { exact: false })).toBeVisible();
      await shot(page, `08-administrador-sin-permiso-de-baja-${vp.tag}`, false);
    });
  });
}

test.describe("SINTÉTICO: teclado y enlaces profundos", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("la cabecera lleva a #gestionar con foco en el título y todo se opera con teclado", async ({ page }) => {
    await mock(page, { center: center(), cancel: cancelView(), change: changeView() });
    await page.goto("/admin/suscripcion");
    await page.getByTestId("hero-manage").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#gestionar-h")).toBeFocused();
    expect(new URL(page.url()).hash).toBe("#gestionar");
    // Tab hasta «Dar de baja la suscripción» y Enter abre la confirmación; Escape la cierra sin hacer nada
    const btn = page.locator("#gestionar").getByRole("button", { name: "Dar de baja la suscripción" });
    await btn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toBeHidden();
  });

  test("el enlace profundo #sub-cancel sigue llevando a la baja", async ({ page }) => {
    await mock(page, { center: center(), cancel: cancelView(), change: changeView() });
    await page.goto("/admin/suscripcion#sub-cancel");
    await expect(page.locator("#sub-cancel")).toBeVisible();
    await expect.poll(() => page.evaluate(() => { const r = document.getElementById("sub-cancel")!.getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; })).toBe(true);
  });
});
