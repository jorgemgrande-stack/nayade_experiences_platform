/**
 * WA08: los textos que el servidor de WhatsApp envía en español (pasos de conexión, errores de Meta, marcadores de
 * mensajes entrantes) tienen traducción alemana en el panel. Meta simulada; sin llamadas reales.
 */
import { describe, expect, it } from "vitest";
import { connectionSetup } from "./whatsappCloud/setup";
import { parseWebhook } from "./whatsappCloud/webhook";
import { MemoryWhatsappStore } from "./whatsappCloud/store";
import { panelText, panelTextMissing } from "../shared/i18n/panelText";
import { translateInboundMarker } from "../shared/i18n/panelTextWhatsappDe";

const URL_A = "https://empresa-a.invalid/api/whatsapp/webhook";
const CREDS: Record<string, string> = { phoneNumberId: "1098765432101", wabaId: "2098765432102", accessToken: "EAAGtoken-de-prueba-whatsapp-0123456789", appSecret: "s".repeat(32), verifyToken: "v".repeat(32) };

function meta(o: { apps?: string[]; failSubscribe?: boolean; foreign?: boolean; rejected?: boolean; down?: boolean } = {}) {
  return async (url: string, init: { method: string; body?: string }) => {
    const res = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json });
    if (o.down) throw new Error("red caída");
    if (o.rejected) return res(401, { error: { code: 190, message: "Invalid token" } });
    if (url.includes("/subscribed_apps")) {
      if (init.method === "POST") return o.failSubscribe ? res(400, { error: { code: 2200, message: "Callback verification failed" } }) : res(200, { success: true });
      return res(200, { data: (o.apps ?? []).map((u) => ({ override_callback_uri: u })) });
    }
    if (url.includes("/phone_numbers")) return res(200, { data: [{ id: o.foreign ? "999999999999" : CREDS.phoneNumberId }] });
    if (url.includes(`/${CREDS.phoneNumberId}?`)) return res(200, { display_phone_number: "+1 555 000 0000", verified_name: "Test" });
    return res(200, { name: "Cuenta" });
  };
}

async function texts(fetch: ReturnType<typeof meta>, creds: Record<string, string>, store = new MemoryWhatsappStore(), subscribe = false): Promise<string[]> {
  const r = await connectionSetup({ credentials: async () => creds, fetch, webhookUrl: () => URL_A, activity: (id) => store.activity(id) }, { subscribe });
  // El detalle del número comprobado son datos de Meta (número y nombre verificado), no un texto del servidor
  return r.steps.flatMap((s) => [s.title, ...(s.key === "number" && s.state === "ok" ? [] : [s.detail]), ...(s.fix ? [s.fix] : [])]);
}

describe("WA08: pasos de conexión traducidos", () => {
  it("todos los textos de todos los estados del asistente tienen alemán", async () => {
    const all: string[] = [];
    // Combinaciones de datos que faltan
    for (const drop of [[], ["phoneNumberId"], ["wabaId"], ["accessToken"], ["phoneNumberId", "wabaId"], ["phoneNumberId", "accessToken"], ["wabaId", "accessToken"], ["phoneNumberId", "wabaId", "accessToken"], ["appSecret"], ["verifyToken"], ["appSecret", "verifyToken"]]) {
      const c = { ...CREDS };
      for (const k of drop) delete c[k];
      all.push(...(await texts(meta(), c)));
    }
    all.push(...(await texts(meta(), { ...CREDS, phoneNumberId: "abc" })));
    for (const o of [{ rejected: true }, { foreign: true }, { down: true }, { apps: [URL_A] }, { apps: [""] }, { apps: [] }, { apps: [], failSubscribe: true }]) all.push(...(await texts(meta(o), CREDS, new MemoryWhatsappStore(), o.failSubscribe === true)));
    all.push(...(await texts(meta({ apps: [] }), CREDS, new MemoryWhatsappStore(), true)));
    const missing = [...new Set(all.flatMap((t) => panelTextMissing(t)))];
    expect(missing).toEqual([]);
  });

  it("traduce frases concretas y deja el español sin cambios", () => {
    expect(panelText("Falta el identificador del número, la clave de acceso del usuario del sistema.", "de")).toBe("Es fehlt: die Nummernkennung, den Zugriffsschlüssel des Systembenutzers.");
    expect(panelText("Aún no ha llegado ningún mensaje.", "de")).toBe("Es ist noch keine Nachricht angekommen.");
    expect(panelText("Aún no ha llegado ningún mensaje.", "es")).toBe("Aún no ha llegado ningún mensaje.");
    expect(panelText("Meta no ha aceptado la petición (HTTP 400): Callback verification failed.", "de")).toBe("Meta hat die Anfrage nicht akzeptiert (HTTP 400): Callback verification failed.");
  });
});

describe("WA08: marcadores de mensajes entrantes", () => {
  it("traduce solo el marcador y conserva el pie del cliente", () => {
    expect(translateInboundMarker("[Imagen] Mi pedido", "de")).toBe("[Bild] Mi pedido");
    expect(translateInboundMarker("[Imagen]", "de")).toBe("[Bild]");
    expect(translateInboundMarker("[Ubicación] Bar Pepe", "de")).toBe("[Standort] Bar Pepe");
    expect(translateInboundMarker("[Mensaje de un tipo que no se muestra aquí]", "de")).toBe("[Nachricht eines Typs, der hier nicht angezeigt wird]");
    expect(translateInboundMarker("Hola [Imagen]", "de")).toBe("Hola [Imagen]");
    expect(translateInboundMarker("[Imagen] Mi pedido", "es")).toBe("[Imagen] Mi pedido");
  });

  it("cada marcador que escribe el webhook tiene traducción", () => {
    const mk = (m: object) => ({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, contacts: [{ wa_id: "34600000101", profile: { name: "C" } }], messages: [{ id: "w", from: "34600000101", timestamp: "1700000000", ...m }] } }] }] });
    for (const m of [{ type: "image", image: {} }, { type: "video", video: {} }, { type: "document", document: {} }, { type: "audio", audio: {} }, { type: "sticker", sticker: {} }, { type: "location", location: { name: "Sitio" } }, { type: "system", system: { body: "x" } }, { type: "order" }]) {
      const body = parseWebhook(mk(m) as any, "1").messages[0]?.text ?? "";
      expect(body).toMatch(/^\[/);
      // «Audio» y «Sticker» se escriben igual en alemán
      if (!/^\[(Audio|Sticker)\]/.test(body)) expect(translateInboundMarker(body, "de")).not.toBe(body);
    }
  });
});
