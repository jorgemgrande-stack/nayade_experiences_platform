/**
 * WhatsApp Business · pasos «Datos de tu cuenta» y «Credenciales» → formulario de WhatsApp en Integraciones, sin backend:
 * respuestas tRPC INVENTADAS en el navegador (page.route) con un almacén que persiste entre recargas, como lo haría la bóveda.
 * Datos ficticios; ninguna conexión real con Meta; ningún secreto real. NO cuenta como verificación de producción.
 *
 *   VISUAL_PORT=5199 pnpm exec playwright test e2e/whatsapp-datos-credenciales.spec.ts --retries=0
 *   CAPTURAS=1 SINT_OUT=<carpeta> para guardar las capturas (rotuladas SINTÉTICO).
 */
import { test, expect, type Page } from "@playwright/test";

test.setTimeout(90_000);
const SHOTS = process.env.CAPTURAS === "1";
const OUT = process.env.SINT_OUT ?? "test-results/whatsapp-datos";
type Any = Record<string, unknown>;

// Valores ficticios de baja entropía (no son claves de ningún servicio; así tampoco los confunde un detector de secretos)
const FICT = {
  phoneNumberId: "100200300400",
  wabaId: "500600700800",
  accessToken: "T".repeat(40),
  appSecret: "A".repeat(24),
  verifyToken: "v".repeat(30),
};
const SECRETS = new Set(["accessToken", "appSecret", "verifyToken"]);

const FIELDS: Array<{ key: keyof typeof FICT; label: string; pattern: string; format: string; secret: boolean }> = [
  { key: "phoneNumberId", label: "Identificador del número", pattern: "^\\d{5,30}$", format: "Solo cifras.", secret: false },
  { key: "wabaId", label: "Identificador de la cuenta de WhatsApp Business", pattern: "^\\d{5,30}$", format: "Solo cifras.", secret: false },
  { key: "accessToken", label: "Clave de acceso", pattern: "^[\\x21-\\x7e]{20,1024}$", format: "Cópiala completa, sin espacios.", secret: true },
  { key: "appSecret", label: "Clave secreta de tu app", pattern: "^[A-Za-z0-9]{16,128}$", format: "Solo letras y números, sin espacios.", secret: true },
  { key: "verifyToken", label: "Clave de verificación de mensajes", pattern: "^[\\x21-\\x7e]{24,256}$", format: "Al menos 24 caracteres, sin espacios.", secret: true },
];

interface Scenario {
  role?: "admin" | "agente" | "user";
  /** pending: módulo contratado y pendiente de configurar · none: sin licencia de WhatsApp */
  licence?: "pending" | "none";
}

const forbidden = { error: { json: { message: "No tienes permiso.", code: -32003, data: { code: "FORBIDDEN", httpStatus: 403 } } } };

async function mock(page: Page, sc: Scenario = {}) {
  const role = sc.role ?? "admin";
  const vault: Record<string, string> = {};
  const saves: Array<Record<string, string>> = [];
  const wire: string[] = [];
  const has = (k: string) => !!vault[k];
  const step = (key: string, ok: boolean) => ({ key, title: key, state: ok ? "ok" : "pending", detail: ok ? "Datos guardados." : "Faltan datos.", fix: null });
  const display = (k: string) => (SECRETS.has(k) ? (has(k) ? "••••" + vault[k].slice(-2) : null) : vault[k] ?? null);
  const card = () => ({
    id: "whatsapp_cloud", group: "customer", title: "WhatsApp Business", summary: "Atiende el WhatsApp de tu empresa desde el panel.",
    configured: Object.keys(vault).length > 0, state: Object.keys(vault).length ? "incomplete" : "off", stateLabel: "Sin configurar", stateDetail: null, canTest: true,
    fields: FIELDS.map((f) => ({ key: f.key, label: f.label, help: null, secret: f.secret, required: true, control: f.secret ? "secret" : "text", options: [], pattern: f.pattern, formatMessage: f.format, example: null, set: has(f.key), display: display(f.key) })),
  });
  const overview = {
    mode: "multi", licensing: "capabilities", plan: null, state: "active", trial: null, capabilities: [],
    visible: [], readOnly: [], setupPending: sc.licence === "none" ? [] : ["whatsapp-ai"], limits: [], upgradeUrl: null,
    consultation: { available: true, until: null, endedAt: null },
  };
  const data = (n: string, input: unknown): unknown => {
    switch (n) {
      case "auth.me": return { id: 1, openId: "o", name: "Persona SINTÉTICA", email: "sintetica@example.invalid", role };
      case "subscription.overview": return overview;
      case "config.getPublicSettings": return { brand_name: "Empresa SINTÉTICA" };
      case "config.listFeatureFlags": return [];
      case "modules.active": return { modules: [], navigation: [] };
      case "panel.navigation": return { entries: [], routes: [] };
      case "notifications.feed": return { totalAlerts: 0, sections: [] };
      case "whatsappCloud.status": return { stage: "not_started", numberPendingVerification: false };
      case "whatsappCloud.setup":
        return {
          steps: [step("account", has("phoneNumberId") && has("wabaId") && has("accessToken")), step("webhook", has("appSecret") && has("verifyToken")), step("number", false), step("subscription", false), step("inbound", false), step("outbound", false)],
          ready: false, webhookUrl: "https://empresa-sintetica.example.invalid/api/whatsapp/webhook", canSubscribe: false,
        };
      case "whatsappCloud.metaSignup": return { available: false };
      case "whatsappCloud.settings": return null;
      case "whatsappCloud.conversations": return [];
      case "whatsappCloud.metaRequirements": return null;
      case "integrations.available": return { available: true };
      case "integrations.list": return [card()];
      case "integrations.save": {
        const v = (input as { values: Record<string, string> }).values;
        saves.push(v);
        Object.assign(vault, v);
        return { saved: Object.keys(v) };
      }
      default: return null;
    }
  };
  await page.route("**/api/trpc/**", async (route) => {
    const req = route.request();
    const names = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/api\/trpc\//, "")).split(",");
    let inputs: Record<string, { json?: unknown }> = {};
    try {
      inputs = req.method() === "POST" ? JSON.parse(req.postData() ?? "{}") : JSON.parse(new URL(req.url()).searchParams.get("input") ?? "{}");
    } catch { /* sin entrada */ }
    const body = names.map((n, i) => {
      wire.push(n);
      // Sin permiso de administración, el servidor rechaza Integraciones
      if (role !== "admin" && n.startsWith("integrations.")) return forbidden;
      return { result: { data: { json: data(n, inputs[String(i)]?.json) } } };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return { vault, saves, wire };
}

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
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await label(page);
  await page.screenshot({ path: `${OUT}/SINTETICO-${name}.png`, fullPage: true });
};

const WA = (paso: string) => `/admin/atencion-comercial/whatsapp-business?tab=conexion&paso=${paso}`;

test.use({ viewport: { width: 1440, height: 900 } });

for (const caso of [
  { paso: "cuenta", titulo: "Datos de tu cuenta", boton: "Abrir el formulario de WhatsApp", campos: ["phoneNumberId", "wabaId", "accessToken"] as const },
  { paso: "claves", titulo: "Credenciales", boton: "Abrir el formulario de WhatsApp", campos: ["appSecret", "verifyToken"] as const },
]) {
  test.describe(`SINTÉTICO paso «${caso.titulo}»`, () => {
    test("filas = ayudas; acceso directo al formulario; editar, guardar, recargar y persistir sin revelar secretos", async ({ page }) => {
      const m = await mock(page);
      await page.goto(WA(caso.paso));
      await expect(page.getByRole("heading", { name: caso.titulo, level: 2 })).toBeVisible();
      const flow = page.getByTestId("module-setup-flow");
      // Las filas son ayudas: no hay ningún campo editable dentro del paso, y el texto lo dice
      await expect(flow.getByRole("textbox")).toHaveCount(0);
      await expect(flow.getByText(/son ayudas/)).toBeVisible();
      await shot(page, `${caso.paso}-01-paso`);

      // Acceso directo e inequívoco al formulario de WhatsApp (sin «No incluido en tu plan»)
      await flow.getByRole("link", { name: caso.boton }).click();
      await expect(page).toHaveURL(new RegExp(`/admin/configuracion/integraciones\\?servicio=whatsapp_cloud&volver=whatsapp&paso=${caso.paso}`));
      await expect(page.getByText("No incluido en tu plan")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "WhatsApp Business", level: 3 })).toBeVisible();
      const form = page.locator("form").filter({ has: page.locator("#whatsapp_cloud-phoneNumberId") });
      await expect(form).toBeVisible();
      await shot(page, `${caso.paso}-02-formulario`);

      // Editar y guardar con datos ficticios
      for (const k of caso.campos) await page.locator(`#whatsapp_cloud-${k}`).fill(FICT[k]);
      await page.getByRole("button", { name: /^Guardar/ }).click();
      await expect.poll(() => m.saves.length).toBe(1);
      expect(Object.keys(m.saves[0]).sort()).toEqual([...caso.campos].sort());

      // Recargar: lo no secreto se muestra; los secretos, nunca (solo máscara/vacío)
      await page.reload();
      await expect(page.locator(`#whatsapp_cloud-phoneNumberId`)).toBeVisible();
      for (const k of caso.campos) {
        const v = await page.locator(`#whatsapp_cloud-${k}`).inputValue();
        if (SECRETS.has(k)) expect(v, `${k} no debe mostrarse`).toBe("");
        else expect(v).toBe(FICT[k]);
      }
      const html = await page.content();
      for (const k of Object.keys(SECRETS.size ? FICT : {}) as Array<keyof typeof FICT>) if (SECRETS.has(k)) expect(html, `${k} en el HTML`).not.toContain(FICT[k]);
      await shot(page, `${caso.paso}-03-recargado`);

      // Volver al paso correcto; el paso queda hecho, sin marcar la conexión real
      await page.getByRole("link", { name: /Volver al asistente de WhatsApp IA/ }).click();
      await expect(page).toHaveURL(new RegExp(`tab=conexion&paso=${caso.paso}`));
      await expect(page.getByRole("heading", { name: caso.titulo, level: 2 })).toBeVisible();
      await expect(page.getByTestId("module-setup-flow").getByText(/Hecho/i).first()).toBeVisible();
      await expect(page.getByTestId("module-setup-flow").getByText(/conectado/i)).toHaveCount(0);
      await shot(page, `${caso.paso}-04-vuelta`);
    });
  });
}

test.describe("SINTÉTICO permisos negativos", () => {
  test("rol sin permiso (agente): no ve el formulario ni los botones; la API de Integraciones lo rechaza", async ({ page }) => {
    const m = await mock(page, { role: "agente" });
    await page.goto(WA("cuenta"));
    await expect(page.getByText(/permiso de administración/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Abrir el formulario de WhatsApp" })).toHaveCount(0);
    await page.goto("/admin/configuracion/integraciones?servicio=whatsapp_cloud&volver=whatsapp&paso=cuenta");
    await expect(page.locator("#whatsapp_cloud-phoneNumberId")).toHaveCount(0);
    expect(m.saves).toHaveLength(0);
    await shot(page, "negativo-agente");
  });
  test("sin licencia de WhatsApp: «No incluido en tu plan» en ambas pantallas, sin formulario", async ({ page }) => {
    const m = await mock(page, { licence: "none" });
    for (const ruta of [WA("cuenta"), "/admin/configuracion/integraciones?servicio=whatsapp_cloud&volver=whatsapp&paso=cuenta"]) {
      await page.goto(ruta);
      await expect(page.getByText("No incluido en tu plan").first()).toBeVisible();
      await expect(page.locator("#whatsapp_cloud-phoneNumberId")).toHaveCount(0);
    }
    expect(m.saves).toHaveLength(0);
    await shot(page, "negativo-sin-licencia");
  });
});
