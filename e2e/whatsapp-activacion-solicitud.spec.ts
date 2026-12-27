/**
 * WhatsApp IA · paso «Activación»: «Pedir la activación» abre UNA solicitud en el soporte, se ve su estado y, cuando el
 * equipo activa el módulo, se abren el primer mensaje y la primera respuesta. Sin backend: respuestas tRPC INVENTADAS en el
 * navegador (page.route), datos ficticios. NO cuenta como verificación de producción.
 *
 *   VISUAL_PORT=5199 pnpm exec playwright test e2e/whatsapp-activacion-solicitud.spec.ts --retries=0
 */
import { test, expect, type Page } from "@playwright/test";

test.setTimeout(90_000);
type Any = Record<string, unknown>;

async function mock(page: Page, o: { ready?: boolean } = {}) {
  const ready = o.ready !== false;
  const state = { active: false, ticket: null as null | { id: number; status: string } };
  const calls = { request: 0, activationRead: 0 };
  const step = (key: string, ok: boolean) => ({ key, title: key, state: ok ? "ok" : "pending", detail: ok ? "Verificado." : "Falta.", fix: null });
  const overview = () => ({
    mode: "multi", licensing: "capabilities", plan: null, state: "active", trial: null, capabilities: [],
    visible: state.active ? ["whatsapp-ai"] : [], readOnly: [], setupPending: state.active ? [] : ["whatsapp-ai"], limits: [], upgradeUrl: null,
    consultation: { available: true, until: null, endedAt: null },
  });
  const view = () => (state.ticket ? { state: "requested", ticketId: state.ticket.id, status: state.ticket.status, createdAt: 1_700_000_000_000 } : { state: "none" });
  const data = (n: string): unknown => {
    switch (n) {
      case "auth.me": return { id: 1, openId: "o", name: "Persona SINTÉTICA", email: "sintetica@example.invalid", role: "admin" };
      case "subscription.overview": return overview();
      case "config.getPublicSettings": return { brand_name: "Empresa SINTÉTICA" };
      case "config.listFeatureFlags": return [];
      case "modules.active": return { modules: [], navigation: [] };
      case "panel.navigation": return { entries: [], routes: [] };
      case "notifications.feed": return { totalAlerts: 0, sections: [] };
      case "whatsappCloud.status": return { stage: "not_started", numberPendingVerification: false };
      case "whatsappCloud.setup":
        return {
          steps: [step("account", ready), step("webhook", ready), step("number", ready), step("subscription", ready), step("inbound", false), step("outbound", false)],
          ready, webhookUrl: "https://empresa-sintetica.example.invalid/api/whatsapp/webhook", canSubscribe: false,
        };
      case "whatsappCloud.metaSignup": return { available: false };
      case "whatsappCloud.settings": return null;
      case "whatsappCloud.conversations": return { rows: [], total: 0 };
      case "whatsappCloud.metaRequirements": return null;
      case "whatsappCloud.activationRequest": calls.activationRead++; return view();
      case "whatsappCloud.requestActivation":
        calls.request++;
        // Como el servidor: si ya hay una abierta, devuelve esa
        if (!state.ticket) state.ticket = { id: 412, status: "open" };
        return view();
      default: return null;
    }
  };
  await page.route("**/api/trpc/**", async (route) => {
    const names = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/api\/trpc\//, "")).split(",");
    const body = names.map((n) => ({ result: { data: { json: data(n) as Any } } }));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return { state, calls };
}

const WA = (paso: string) => `/admin/atencion-comercial/whatsapp-business?tab=conexion&paso=${paso}`;
test.use({ viewport: { width: 1440, height: 900 } });

test.describe("SINTÉTICO paso «Activación»", () => {
  test("pide la activación una sola vez, muestra el estado y, activado por el equipo, abre los pasos 5 y 6", async ({ page }) => {
    const m = await mock(page);
    await page.goto(WA("activacion"));
    const flow = page.getByTestId("module-setup-flow");
    await expect(page.getByRole("heading", { name: "Activación", level: 2 })).toBeVisible();

    // El botón ya no manda a Soporte: crea la solicitud desde el propio asistente
    const pedir = flow.getByRole("button", { name: "Pedir la activación" });
    await expect(pedir).toBeVisible();
    await expect(flow.getByRole("link", { name: "Pedir la activación" })).toHaveCount(0);
    await pedir.click();
    await expect(flow.getByText(/Solicitud nº 412/)).toBeVisible();
    await expect(flow.getByText(/Recibida/)).toBeVisible();
    expect(m.calls.request).toBe(1);
    expect(page.url()).toContain("/admin/atencion-comercial/whatsapp-business");

    // Ya enviada: no se puede pedir otra vez desde el asistente; hay acceso a la solicitud
    await expect(flow.getByRole("button", { name: "Pedir la activación" })).toHaveCount(0);
    await expect(flow.getByRole("link", { name: "Ver mi solicitud" })).toBeVisible();

    // Recargar conserva el estado (viene del servidor, no del navegador) y sigue sin duplicar
    await page.reload();
    await expect(flow.getByText(/Solicitud nº 412/)).toBeVisible();
    expect(m.calls.request).toBe(1);

    // Todavía no activado: «Comprobar» no abre los pasos 5 y 6
    await flow.getByRole("button", { name: "Comprobar si ya está activado" }).click();
    await expect(flow.getByText(/Solicitud nº 412/)).toBeVisible();

    // El equipo activa el módulo desde su panel (aquí: se simula el cambio de licencia)
    m.state.active = true;
    // Al activarse, el propio botón desaparece al refrescar la licencia: se pulsa una vez, sin reintentos
    await flow.getByRole("button", { name: "Comprobar si ya está activado" }).evaluate((el) => (el as HTMLButtonElement).click());
    await expect(flow.getByRole("button", { name: "Pedir la activación" })).toHaveCount(0);
    await page.goto(WA("mensaje"));
    await expect(page.getByRole("heading", { name: "Primer mensaje", level: 2 })).toBeVisible();
    await expect(flow.getByText(/Se prueba con el módulo activo: los mensajes que lleguen antes no se guardan/)).toHaveCount(0);
    await expect(flow.getByText(/Escribe «hola» a tu número/)).toBeVisible();
    await page.goto(WA("respuesta"));
    await expect(flow.getByText(/Responde a esa conversación desde la Bandeja/)).toBeVisible();
  });

  test("sin la conexión verificada no se ofrece pedir la activación", async ({ page }) => {
    const m = await mock(page, { ready: false });
    await page.goto(WA("activacion"));
    const flow = page.getByTestId("module-setup-flow");
    await expect(page.getByRole("heading", { name: "Activación", level: 2 })).toBeVisible();
    await expect(flow.getByRole("button", { name: "Pedir la activación" })).toHaveCount(0);
    await expect(flow.getByText(/Termina antes los pasos anteriores/)).toBeVisible();
    expect(m.calls.request).toBe(0);
  });
});
