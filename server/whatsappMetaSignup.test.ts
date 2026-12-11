/**
 * «Conectar con Meta» (Meta simulada): alta completa, reanudación tras cada fallo sin duplicar nada, un número de otra
 * empresa, estado manipulado, secretos fuera de las respuestas y la ventana intermedia.
 */
import { describe, expect, it } from "vitest";
import { completeSignup, continueSignup, metaPlatform, readState, signState, signupProgress, withPlatformSecret, type SignupDeps } from "./whatsappCloud/metaSignup";
import { metaSignupPageHandler } from "./whatsappCloud/metaSignupPage";
import { connectionSetup } from "./whatsappCloud/setup";
import { MemoryWhatsappStore } from "./whatsappCloud/store";
import { getProvider, validateFields } from "./_core/credentials/catalog";
import { supportProcedureKind } from "./_core/support/policy";

const URL_A = "https://empresa-a.elephantsource.es/api/whatsapp/webhook";
const URL_B = "https://empresa-b.elephantsource.es/api/whatsapp/webhook";
// Valores ficticios, construidos para que no parezcan claves
const APP_ID = "111122223333";
const APP_SECRET = "a".repeat(32);
const TOKEN = ["clave", "ficticia", "de", "empresa"].join("-");
const CODE = "codigo-ficticio";
const WABA = "2098765432102";
const PHONE = "1098765432101";
const ENV = { ES_WA_APP_ID: APP_ID, ES_WA_APP_SECRET: APP_SECRET, ES_WA_SIGNUP_CONFIG_ID: "444455556666", ES_WA_SIGNUP_TENANTS: "17, 21" };
const PLATFORM = metaPlatform(ENV)!;

function meta(o: { callback?: string } = {}) {
  const state = { callback: o.callback ?? "", failExchange: false, failSubscribe: false, failRegister: null as null | number, down: false, foreignNumber: false };
  const writes: string[] = [];
  const pins: string[] = [];
  const fetch = async (url: string, init: { method: string; body?: string }) => {
    const res = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json });
    if (url.includes("/oauth/access_token")) return state.failExchange ? res(400, { error: { code: 100, message: `bad code ${APP_SECRET}` } }) : res(200, { access_token: TOKEN });
    if (state.down) return res(503, {});
    if (url.includes("/subscribed_apps")) {
      if (init.method === "POST") {
        if (state.failSubscribe) return res(400, { error: { code: 2200, message: "Callback verification failed" } });
        state.callback = JSON.parse(init.body!).override_callback_uri;
        writes.push("subscribe");
        return res(200, { success: true });
      }
      return res(200, { data: state.callback ? [{ whatsapp_business_api_data: { id: APP_ID }, override_callback_uri: state.callback }] : [] });
    }
    if (url.endsWith("/register")) {
      pins.push(JSON.parse(init.body!).pin);
      if (state.failRegister) return res(400, { error: { code: state.failRegister, message: "register failed" } });
      writes.push("register");
      return res(200, { success: true });
    }
    if (url.includes("/phone_numbers")) return res(200, { data: [{ id: state.foreignNumber ? "999999999999" : PHONE }] });
    return res(200, {});
  };
  return { fetch, state, writes, pins };
}

function company(m: ReturnType<typeof meta>, initial: Record<string, string> = {}) {
  const vault: Record<string, string> = { ...initial };
  const store = new MemoryWhatsappStore();
  let paused = 0;
  const deps: SignupDeps = {
    platform: PLATFORM,
    fetch: m.fetch,
    credentials: async () => withPlatformSecret({ ...vault }, PLATFORM),
    save: async (values) => {
      // Los mismos formatos que exige la bóveda real
      expect(validateFields(getProvider("whatsapp_cloud")!, values)).toEqual([]);
      for (const [k, v] of Object.entries(values)) {
        if (v === "") delete vault[k];
        else vault[k] = v;
      }
    },
    webhookUrl: () => URL_A,
    activity: (id) => store.activity(id),
    pauseAutoReplies: async () => {
      paused += 1;
    },
  };
  return { deps, vault, store, paused: () => paused };
}

const INPUT = { code: CODE, wabaId: WABA, phoneNumberId: PHONE };

describe("activación", () => {
  it("apagado sin las tres variables; solo las empresas de la lista", () => {
    expect(metaPlatform({})).toBeNull();
    expect(metaPlatform({ ...ENV, ES_WA_APP_SECRET: "" })).toBeNull();
    expect([...PLATFORM.tenants]).toEqual(["17", "21"]);
    expect(metaPlatform({ ...ENV, ES_WA_SIGNUP_TENANTS: "" })!.tenants.size).toBe(0);
  });

  it("soporte no puede conectar en nombre de la empresa", () => {
    for (const p of ["whatsappCloud.metaStart", "whatsappCloud.metaComplete", "whatsappCloud.metaContinue"]) expect(supportProcedureKind(p)).toBe("forbidden");
  });
});

describe("estado firmado", () => {
  const data = { tenantId: "17", userId: 5, returnOrigin: "https://empresa-a.elephantsource.es" };
  it("vale 30 minutos y no admite cambios ni otra app", () => {
    const now = new Date("2026-12-11T10:00:00Z");
    const token = signState(PLATFORM, data, now);
    expect(readState(PLATFORM, token, now)).toMatchObject(data);
    expect(readState(PLATFORM, token, new Date("2026-12-11T10:31:00Z"))).toBeNull();
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), tenantId: "99" })).toString("base64url");
    expect(readState(PLATFORM, `${forged}.${sig}`, now)).toBeNull();
    expect(readState({ ...PLATFORM, appSecret: "b".repeat(32) }, token, now)).toBeNull();
    expect(readState(PLATFORM, undefined, now)).toBeNull();
  });
});

describe("alta", () => {
  it("autoriza, suscribe, registra y deja la conexión lista para recibir", async () => {
    const m = meta();
    const c = company(m);
    const r = await completeSignup(c.deps, INPUT);
    expect(r).toMatchObject({ stage: "connected", numberConnected: true, firstMessageReceived: false, replyDelivered: false, failure: null });
    expect(m.writes).toEqual(["subscribe", "register"]);
    expect(m.state.callback).toBe(URL_A);
    expect(c.paused()).toBe(1);
    expect(c.vault).toMatchObject({ connectionMode: "platform", wabaId: WABA, phoneNumberId: PHONE });
    // El secreto de nuestra app nunca se guarda en la empresa
    expect(Object.values(c.vault)).not.toContain(APP_SECRET);
    for (const secret of [TOKEN, APP_SECRET, c.vault.verifyToken, c.vault.signupPin]) expect(JSON.stringify(r)).not.toContain(secret);
    // El asistente da por buenos los pasos de datos, claves y suscripción
    const setup = await connectionSetup({ credentials: c.deps.credentials, fetch: m.fetch, webhookUrl: c.deps.webhookUrl, activity: c.deps.activity });
    expect(setup.steps.find((s) => s.key === "webhook")!.state).toBe("ok");
  });

  it("autorizar otra vez el mismo número no duplica nada", async () => {
    const m = meta();
    const c = company(m);
    await completeSignup(c.deps, INPUT);
    const verifyToken = c.vault.verifyToken;
    expect((await completeSignup(c.deps, INPUT)).stage).toBe("connected");
    expect(m.writes).toEqual(["subscribe", "register"]);
    expect(c.vault.verifyToken).toBe(verifyToken);
  });

  it("código caducado: no guarda nada y pide autorizar de nuevo", async () => {
    const m = meta();
    m.state.failExchange = true;
    const c = company(m);
    const r = await completeSignup(c.deps, INPUT);
    expect(r).toMatchObject({ stage: "not_started", failure: { fix: expect.stringContaining("Conectar con Meta") } });
    expect(c.vault).toEqual({});
    expect(JSON.stringify(r)).not.toContain(APP_SECRET);
  });

  it("si falla la suscripción, «Continuar conexión» retoma sin volver a autorizar", async () => {
    const m = meta();
    m.state.failSubscribe = true;
    const c = company(m);
    expect(await completeSignup(c.deps, INPUT)).toMatchObject({ stage: "in_progress", numberConnected: false, failure: { fix: expect.stringContaining("Continuar conexión") } });
    m.state.failSubscribe = false;
    expect((await continueSignup(c.deps)).stage).toBe("connected");
    expect(m.writes).toEqual(["subscribe", "register"]);
  });

  it("si falla el registro, reintenta con el mismo PIN y sin suscribir otra vez", async () => {
    const m = meta();
    m.state.failRegister = 133005;
    const c = company(m);
    const r = await completeSignup(c.deps, INPUT);
    expect(r.failure!.message).toContain("PIN");
    m.state.failRegister = null;
    expect((await continueSignup(c.deps)).stage).toBe("connected");
    expect(m.writes).toEqual(["subscribe", "register"]);
    expect(m.pins).toHaveLength(2);
    expect(m.pins[0]).toBe(m.pins[1]);
    expect(m.pins[0]).toMatch(/^\d{6}$/);
  });

  it("#133006: queda «pendiente de verificación», se recuerda y se completa tras verificar", async () => {
    const m = meta();
    m.state.failRegister = 133006;
    const c = company(m);
    const r = await completeSignup(c.deps, INPUT);
    expect(r).toMatchObject({ stage: "in_progress", numberConnected: false, needsVerification: true });
    expect(r.failure!.message).toContain("pendiente de verificación");
    expect(r.failure!.fix).toContain("Administrador de WhatsApp");
    // Al volver a la pantalla sigue viéndose
    expect(await signupProgress(c.deps)).toMatchObject({ needsVerification: true });
    m.state.failRegister = null;
    expect(await continueSignup(c.deps)).toMatchObject({ stage: "connected", needsVerification: false });
    expect(c.vault.pendingVerificationPhoneId).toBeUndefined();
  });

  it("Meta caído tras autorizar: conserva la autorización y se completa después", async () => {
    const m = meta();
    m.state.down = true;
    const c = company(m);
    expect((await completeSignup(c.deps, INPUT)).stage).toBe("in_progress");
    m.state.down = false;
    expect((await continueSignup(c.deps)).stage).toBe("connected");
  });

  it("una cuenta conectada a otra empresa no se toca", async () => {
    const m = meta({ callback: URL_B });
    const c = company(m);
    const r = await completeSignup(c.deps, INPUT);
    expect(r.failure!.message).toContain("otra empresa");
    expect(c.vault).toEqual({});
    expect(m.writes).toEqual([]);
    expect(m.state.callback).toBe(URL_B);
  });

  it("un número que no es de la cuenta autorizada se rechaza", async () => {
    const m = meta();
    m.state.foreignNumber = true;
    const c = company(m);
    expect((await completeSignup(c.deps, INPUT)).failure!.message).toContain("no pertenece");
    expect(c.vault).toEqual({});
  });

  it("identificadores que no son de Meta no llegan a ninguna llamada", async () => {
    const m = meta();
    const c = company(m);
    expect((await completeSignup(c.deps, { ...INPUT, wabaId: "../me" })).stage).toBe("not_started");
    expect(c.vault).toEqual({});
  });

  it("no sobrescribe una conexión manual", async () => {
    const m = meta();
    const manual = { phoneNumberId: PHONE, wabaId: WABA, accessToken: "clave-manual", appSecret: "c".repeat(32) };
    const c = company(m, manual);
    expect(await completeSignup(c.deps, INPUT)).toMatchObject({ manualInUse: true, failure: { fix: expect.stringContaining("Integraciones") } });
    expect(c.vault).toEqual(manual);
    expect(await signupProgress(c.deps)).toMatchObject({ stage: "not_started", manualInUse: true });
  });
});

describe("firma de los mensajes", () => {
  it("las conexiones del botón usan el secreto de nuestra app; las manuales, el suyo", () => {
    expect(withPlatformSecret({ connectionMode: "platform" }, PLATFORM).appSecret).toBe(APP_SECRET);
    expect(withPlatformSecret({ appSecret: "propio" }, PLATFORM).appSecret).toBe("propio");
    expect(withPlatformSecret({ connectionMode: "platform", appSecret: "propio" }, PLATFORM).appSecret).toBe("propio");
    expect(withPlatformSecret({}, PLATFORM).appSecret).toBeUndefined();
    expect(withPlatformSecret({ connectionMode: "platform" }, null).appSecret).toBeUndefined();
  });
});

describe("ventana intermedia", () => {
  const open = (platform: typeof PLATFORM | null, state?: string) => {
    const out = { status: 0, body: "", headers: {} as Record<string, string> };
    const res: any = {
      setHeader: (k: string, v: string) => void (out.headers[k] = v),
      status: (s: number) => ((out.status = s), res),
      type: () => res,
      send: (b: string) => ((out.body = b), res),
    };
    metaSignupPageHandler({ platform: () => platform })({ query: { state } } as any, res);
    return out;
  };

  it("sin app configurada o sin estado válido no carga nada de Meta", () => {
    expect(open(null).status).toBe(404);
    const bad = open(PLATFORM, "falso.estado");
    expect(bad.status).toBe(400);
    expect(bad.body).not.toContain("facebook");
  });

  it("devuelve el resultado solo al panel del estado y no expone el secreto", () => {
    const r = open(PLATFORM, signState(PLATFORM, { tenantId: "17", userId: 5, returnOrigin: "https://empresa-a.elephantsource.es" }));
    expect(r.status).toBe(200);
    expect(r.body).toContain('"returnOrigin":"https://empresa-a.elephantsource.es"');
    expect(r.body).toContain("override_default_response_type:true");
    expect(r.body).not.toContain(APP_SECRET);
    expect(r.headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  });
});
