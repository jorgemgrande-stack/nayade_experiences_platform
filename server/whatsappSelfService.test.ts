/**
 * Elephant WhatsApp AI en autoservicio: en qué paso está cada empresa (botón de la ficha), apertura de «Conectar con
 * Meta» a cualquier empresa con el módulo, requisitos pendientes en Meta y estado de la tarjeta de Integraciones.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));

const { WhatsappService } = await import("./whatsappCloud/service");
const { MemoryWhatsappStore } = await import("./whatsappCloud/store");
const { messagingHealth } = await import("./whatsappCloud/graph");
const { metaPlatform, signupEnabledFor } = await import("./whatsappCloud/metaSignup");
const { IntegrationVault, MemoryCredentialStore, keyringFromEnv } = await import("./_core/credentials/vault");
const { whatsappNextStep } = await import("../shared/whatsappCloud");

const PHONE = "1098765432101";
// Valores ficticios de prueba (no son claves)
const MANUAL = { phoneNumberId: PHONE, wabaId: "2098765432102", accessToken: "token-de-prueba-whatsapp-0123456789", appSecret: "s".repeat(32), verifyToken: "verificacion-de-prueba-0123456789" }; // gitleaks:allow (valores ficticios de prueba)

function service(creds: Record<string, string>) {
  const store = new MemoryWhatsappStore();
  const svc = new WhatsappService({
    store,
    credentials: async () => creds,
    fetch: async () => {
      throw new Error("el estado no consulta a Meta");
    },
    llm: async () => "",
    knowledge: async () => "",
    companyName: () => "Empresa QA",
    quota: { reserve: async () => true, release: async () => undefined },
    webhookUrl: () => "https://empresa-a.elephantsource.es/api/whatsapp/webhook",
  });
  return { svc, store };
}
const inbound = {
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PHONE }, contacts: [{ wa_id: "34600000000", profile: { name: "Prueba" } }], messages: [{ id: "wamid.1", from: "34600000000", timestamp: "1800000000", type: "text", text: { body: "hola" } }] } }] }],
};

describe("paso en el que está la conexión", () => {
  it("sin datos: «Conectar WhatsApp», directo a la pestaña de conexión", async () => {
    // La clave secreta sola no cuenta: la pone la plataforma
    for (const creds of [{}, { appSecret: "s".repeat(32) }] as Record<string, string>[]) expect((await service(creds).svc.status()).stage).toBe("none");
    expect(whatsappNextStep("none")).toEqual({ label: "Conectar WhatsApp", href: "/admin/atencion-comercial/whatsapp-business?tab=conexion" });
  });

  it("a medias o pendiente de verificación: «Continuar conexión»", async () => {
    expect((await service({ phoneNumberId: PHONE }).svc.status()).stage).toBe("partial");
    expect((await service({ ...MANUAL, connectionMode: "platform", connectedPhoneId: PHONE, pendingVerificationPhoneId: PHONE }).svc.status()).stage).toBe("partial");
    expect((await service({ ...MANUAL, connectionMode: "platform" }).svc.status()).stage).toBe("partial");
    expect(whatsappNextStep("partial").label).toBe("Continuar conexión");
  });

  it("conexión manual completa: solo está conectada cuando ha llegado un mensaje", async () => {
    const { svc } = service(MANUAL);
    expect((await svc.status()).stage).toBe("partial");
    await svc.handleWebhook(inbound);
    expect((await svc.status()).stage).toBe("connected");
    expect(whatsappNextStep("connected")).toEqual({ label: "Abrir la bandeja", href: "/admin/atencion-comercial/whatsapp-business" });
  });

  it("conectada con el botón: lista sin esperar al primer mensaje", async () => {
    expect((await service({ ...MANUAL, connectionMode: "platform", connectedPhoneId: PHONE }).svc.status()).stage).toBe("connected");
  });
});

describe("«Conectar con Meta» para empresas nuevas", () => {
  const env = (tenants: string) => ({ ES_WA_APP_ID: "900000000000001", ES_WA_APP_SECRET: "secreto-ficticio", ES_WA_SIGNUP_CONFIG_ID: "900000000000002", ES_WA_SIGNUP_TENANTS: tenants }); // gitleaks:allow (valores ficticios de prueba)

  it("vacía: ninguna; lista: solo las nombradas; *: cualquiera", () => {
    expect(signupEnabledFor(metaPlatform(env(""))!, "empresa-nueva")).toBe(false);
    expect(signupEnabledFor(metaPlatform(env("piloto"))!, "empresa-nueva")).toBe(false);
    expect(signupEnabledFor(metaPlatform(env("piloto"))!, "piloto")).toBe(true);
    expect(signupEnabledFor(metaPlatform(env("*"))!, "empresa-nueva")).toBe(true);
  });
});

describe("requisitos pendientes en Meta", () => {
  const creds = { phoneNumberId: PHONE, accessToken: MANUAL.accessToken };
  const answer = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

  it("traduce bloqueos y límites a una lista con su solución", async () => {
    const r = await messagingHealth(
      answer({
        health_status: {
          can_send_message: "BLOCKED",
          entities: [
            { entity_type: "PHONE_NUMBER", can_send_message: "LIMITED", additional_info: ["Your display name has not been approved yet."] },
            { entity_type: "WABA", can_send_message: "BLOCKED", errors: [{ error_code: 1, error_description: "There is an error with the payment method.", possible_solution: "Add a payment method." }] },
            { entity_type: "APP", can_send_message: "AVAILABLE" },
          ],
        },
      }),
      creds,
    );
    expect(r.canSend).toBe("blocked");
    expect(r.items).toEqual([
      { entity: "number", blocked: false, text: "Your display name has not been approved yet.", solution: null },
      { entity: "account", blocked: true, text: "There is an error with the payment method.", solution: "Add a payment method." },
    ]);
  });

  it("sin datos de Meta no da por bueno el envío", async () => {
    expect(await messagingHealth(answer({ id: PHONE }), creds)).toEqual({ canSend: "unknown", items: [] });
  });
});

describe("tarjeta de Integraciones con conexión por botón", () => {
  const ring = keyringFromEnv({ INTEGRATION_KEYS: `k1:${Buffer.alloc(32, 7).toString("base64")}`, INTEGRATION_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const required = async (values: Record<string, string>) => {
    const vault = new IntegrationVault(new MemoryCredentialStore(), () => "empresa-a", () => ring);
    await vault.save("whatsapp_cloud", values, "u");
    return (await vault.status(["whatsapp_cloud"]))[0].fields.find((f) => f.key === "appSecret")!.required;
  };

  it("no pide la clave secreta de una app propia; en la conexión manual sigue siendo obligatoria", async () => {
    expect(await required({ phoneNumberId: PHONE, connectionMode: "platform" })).toBe(false);
    expect(await required({ phoneNumberId: PHONE })).toBe(true);
  });
});
