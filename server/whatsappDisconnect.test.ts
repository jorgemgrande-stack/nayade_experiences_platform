/**
 * «Quitar datos» de WhatsApp (Meta simulada): desuscripción confirmada, suscripción ya eliminada, errores de Meta con
 * reintento, cuenta compartida y borrado forzado solo en Elephant.
 */
import { describe, expect, it } from "vitest";
import { disconnectWhatsapp, type DisconnectDeps } from "./whatsappCloud/disconnect";
import type { GraphFetch } from "./whatsappCloud/graph";
import { WhatsappService } from "./whatsappCloud/service";
import { MemoryWhatsappStore } from "./whatsappCloud/store";

const URL_A = "https://empresa-a.elephantsource.es/api/whatsapp/webhook";
const URL_B = "https://empresa-b.elephantsource.es/api/whatsapp/webhook";
const APP_ID = "111122223333";
const OTHER_APP = "999988887777";
const TOKEN = ["clave", "ficticia", "de", "empresa"].join("-");
const WABA = "2098765432102";
const PLATFORM_VAULT = { connectionMode: "platform", wabaId: WABA, accessToken: TOKEN, phoneNumberId: "1098765432101" };
const MANUAL_VAULT = { wabaId: WABA, accessToken: TOKEN, phoneNumberId: "1098765432101" };

type Sub = { appId: string; callbackUrl: string };

function setup(subs: Sub[], vault: Record<string, string> = PLATFORM_VAULT) {
  const meta = {
    subs: [...subs],
    /** Respuesta de error para las lecturas o para el borrado. */
    failRead: null as null | { status: number; code: number },
    failDelete: null as null | { status: number; code: number },
    /** Meta borra, pero la respuesta se pierde. */
    loseDeleteReply: false,
    /** Meta dice que sí, pero no borra. */
    ignoreDelete: false,
    deletes: 0,
  };
  let stored: Record<string, string> = { ...vault };
  const res = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json });
  const deps: DisconnectDeps = {
    platformAppId: APP_ID,
    fetch: async (url, init) => {
      expect(url).not.toContain(TOKEN);
      if (url.includes(`/${WABA}/phone_numbers`)) return res(200, { data: [{ id: PLATFORM_VAULT.phoneNumberId }] });
      expect(url).toContain(`/${WABA}/subscribed_apps`);
      if (init.method === "DELETE") {
        if (meta.failDelete) return res(meta.failDelete.status, { error: { code: meta.failDelete.code, message: `fallo ${TOKEN}` } });
        meta.deletes += 1;
        if (!meta.ignoreDelete) meta.subs = meta.subs.filter((s) => s.appId !== APP_ID);
        if (meta.loseDeleteReply) throw new Error("conexión cortada");
        return res(200, { success: true });
      }
      expect(init.method).toBe("GET");
      if (meta.failRead) return res(meta.failRead.status, { error: { code: meta.failRead.code, message: `fallo ${TOKEN}` } });
      return res(200, { data: meta.subs.map((s) => ({ whatsapp_business_api_data: { id: s.appId }, override_callback_uri: s.callbackUrl })) });
    },
    credentials: async () => ({ ...stored }),
    webhookUrl: () => URL_A,
    clear: async () => {
      stored = {};
    },
  };
  return { deps, meta, stored: () => stored };
}

describe("desconexión correcta", () => {
  it("desuscribe la app, lo confirma en Meta y borra los datos", async () => {
    const s = setup([{ appId: APP_ID, callbackUrl: URL_A }]);
    const r = await disconnectWhatsapp(s.deps);
    expect(r).toMatchObject({ ok: true, meta: "unsubscribed", pending: [] });
    expect(s.meta.subs).toEqual([]);
    expect(s.stored()).toEqual({});
  });

  it("conexión manual: desuscribe la que apunta a esta empresa", async () => {
    const s = setup([{ appId: APP_ID, callbackUrl: URL_A }], MANUAL_VAULT);
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "unsubscribed" });
    expect(s.stored()).toEqual({});
  });

  it("si Meta borra pero la respuesta se pierde, se da por hecho", async () => {
    const s = setup([{ appId: APP_ID, callbackUrl: URL_A }]);
    s.meta.loseDeleteReply = true;
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "unsubscribed" });
  });
});

describe("suscripción ya eliminada", () => {
  it("no intenta borrar nada en Meta y limpia Elephant", async () => {
    const s = setup([]);
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "already_removed" });
    expect(s.meta.deletes).toBe(0);
    expect(s.stored()).toEqual({});
  });

  it("las apps de terceros no cuentan como nuestra suscripción", async () => {
    const s = setup([{ appId: OTHER_APP, callbackUrl: "https://otro.example/webhook" }]);
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "already_removed" });
    expect(s.meta.deletes).toBe(0);
    expect(s.meta.subs).toHaveLength(1);
  });
});

describe("error de Meta", () => {
  it.each([
    ["al leer las suscripciones", "failRead" as const],
    ["al desuscribir", "failDelete" as const],
  ])("%s: no borra nada, dice qué queda pendiente y el reintento termina", async (_, which) => {
    const s = setup([{ appId: APP_ID, callbackUrl: URL_A }]);
    s.meta[which] = { status: 500, code: 1 };
    const r = await disconnectWhatsapp(s.deps);
    expect(r).toMatchObject({ ok: false, meta: "pending" });
    expect(r.pending).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(s.stored()).toEqual(PLATFORM_VAULT);

    s.meta[which] = null;
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "unsubscribed" });
    expect(s.stored()).toEqual({});
  });

  it("si Meta dice que sí pero sigue suscrita, queda pendiente", async () => {
    const s = setup([{ appId: APP_ID, callbackUrl: URL_A }]);
    s.meta.ignoreDelete = true;
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: false, meta: "pending" });
    expect(s.stored()).toEqual(PLATFORM_VAULT);
  });

  it("clave rechazada: conserva los datos y ofrece quitarlos solo de Elephant", async () => {
    const s = setup([{ appId: APP_ID, callbackUrl: URL_A }]);
    s.meta.failRead = { status: 401, code: 190 };
    const r = await disconnectWhatsapp(s.deps);
    expect(r.message).toContain("Quitar solo de Elephant");
    expect(s.stored()).toEqual(PLATFORM_VAULT);

    const forced = await disconnectWhatsapp(s.deps, { force: true });
    expect(forced).toMatchObject({ ok: true, meta: "skipped" });
    expect(forced.pending).toHaveLength(1);
    expect(s.meta.deletes).toBe(0);
    expect(s.stored()).toEqual({});
  });
});

describe("cuenta compartida", () => {
  it.each([
    ["otra empresa de Elephant", PLATFORM_VAULT, URL_B],
    ["la dirección general de la app", PLATFORM_VAULT, ""],
    ["otra empresa (conexión manual)", MANUAL_VAULT, URL_B],
  ])("usada por %s: no se desuscribe", async (_, vault, callbackUrl) => {
    const s = setup([{ appId: APP_ID, callbackUrl }], vault);
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "shared" });
    expect(s.meta.deletes).toBe(0);
    expect(s.meta.subs).toEqual([{ appId: APP_ID, callbackUrl }]);
    expect(s.stored()).toEqual({});
  });
});

describe("sin conexión completa", () => {
  it("datos a medias: se borran sin llamar a Meta", async () => {
    const s = setup([], { phoneNumberId: "1098765432101" });
    expect(await disconnectWhatsapp(s.deps)).toMatchObject({ ok: true, meta: "skipped", pending: [] });
    expect(s.stored()).toEqual({});
  });

  it("si no se puede leer la bóveda, falla y no borra", async () => {
    const s = setup([]);
    await expect(disconnectWhatsapp({ ...s.deps, credentials: async () => Promise.reject(new Error("sin base de datos")) })).rejects.toThrow("sin base de datos");
    expect(s.stored()).toEqual(PLATFORM_VAULT);
  });
});

/**
 * Dos empresas con la MISMA app y la misma cuenta de WhatsApp Business. Meta simulada con su orden de entrega: la
 * dirección del número, si no la de la cuenta, si no la general de la app; sin la app suscrita no entrega nada.
 */
function twoConnections(o: { account: string; numbers: Record<string, string> }) {
  const PHONE_A = "1098765432101";
  const PHONE_B = "1098765432202";
  const meta = { subscribed: true, account: o.account, numbers: o.numbers };
  const res = (json: unknown) => ({ ok: true, status: 200, json: async () => json });
  const fetch: GraphFetch = async (url, init) => {
    if (url.includes(`/${WABA}/phone_numbers`)) {
      return res({ data: [PHONE_A, PHONE_B].map((id) => ({ id, webhook_configuration: { ...(meta.numbers[id] ? { phone_number: meta.numbers[id] } : {}) } })) });
    }
    expect(url).toContain(`/${WABA}/subscribed_apps`);
    if (init.method === "DELETE") meta.subscribed = false;
    // POST sin cuerpo: quita la dirección propia de la cuenta y mantiene la suscripción
    if (init.method === "POST") {
      expect(init.body).toBeUndefined();
      meta.subscribed = true;
      meta.account = "";
    }
    if (init.method !== "GET") return res({ success: true });
    return res({ data: meta.subscribed ? [{ whatsapp_business_api_data: { id: APP_ID }, override_callback_uri: meta.account }] : [] });
  };
  const company = (url: string, phoneNumberId: string) => {
    let vault: Record<string, string> = { ...PLATFORM_VAULT, phoneNumberId, appSecret: "secreto-ficticio-de-la-app" };
    const store = new MemoryWhatsappStore(() => Date.now());
    const service = new WhatsappService({
      store,
      credentials: async () => vault,
      fetch,
      llm: async () => "",
      knowledge: async () => "",
      companyName: () => "Empresa QA",
      quota: { reserve: async () => false, release: async () => {} },
      webhookUrl: () => url,
    });
    const deps: DisconnectDeps = { platformAppId: APP_ID, fetch, credentials: async () => vault, webhookUrl: () => url, clear: async () => void (vault = {}) };
    return { url, phoneNumberId, store, service, deps };
  };
  const a = company(URL_A, PHONE_A);
  const b = company(URL_B, PHONE_B);
  let n = 0;
  /** Un cliente escribe al número de `to`: ¿lo recibe esa empresa? */
  const receives = async (to: typeof a) => {
    if (!meta.subscribed) return false;
    const target = meta.numbers[to.phoneNumberId] || meta.account;
    const company = [a, b].find((x) => x.url === target);
    if (!company) return false;
    const message = { from: "34600000000", id: `wamid.${++n}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "hola" } };
    const r = await company.service.handleWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: to.phoneNumberId }, messages: [message] } }] }] });
    return company === to && r.inbound.length === 1;
  };
  return { a, b, meta, receives, PHONE_B };
}

describe("dos conexiones con la misma app: la que queda sigue recibiendo", () => {
  it("la otra recibe por la dirección de la cuenta: al quitar la primera no se toca nada", async () => {
    const t = twoConnections({ account: URL_B, numbers: {} });
    expect(await t.receives(t.b)).toBe(true);
    expect(await disconnectWhatsapp(t.a.deps)).toMatchObject({ ok: true, meta: "shared" });
    expect(t.meta).toMatchObject({ subscribed: true, account: URL_B });
    expect(await t.receives(t.b)).toBe(true);
  });

  it("la otra recibe por la dirección de su número: se libera la de la cuenta sin desuscribir la app", async () => {
    const t = twoConnections({ account: URL_A, numbers: { "1098765432202": URL_B } });
    expect(await t.receives(t.a)).toBe(true);
    expect(await t.receives(t.b)).toBe(true);
    expect(await disconnectWhatsapp(t.a.deps)).toMatchObject({ ok: true, meta: "shared" });
    expect(t.meta).toMatchObject({ subscribed: true, account: "" });
    expect(await t.receives(t.b)).toBe(true);
    expect(await t.receives(t.a)).toBe(false);
  });

  it("al quitar después la última, ya sí se desuscribe", async () => {
    const t = twoConnections({ account: URL_B, numbers: {} });
    await disconnectWhatsapp(t.a.deps);
    expect(await disconnectWhatsapp(t.b.deps)).toMatchObject({ ok: true, meta: "unsubscribed" });
    expect(t.meta.subscribed).toBe(false);
  });
});
