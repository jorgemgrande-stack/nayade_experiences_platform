/**
 * Consentimiento por categorías: cada integración obedece solo a la suya. Los cinco escenarios del diagnóstico, sobre
 * los clientes reales de GA4 y de Meta con un navegador simulado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_KEY, cookieExpirations, cookiesToDelete, grantedFrom, gtagConsent, hadAdConsent, type Granted } from "../shared/consent";

const choice = (analytics: boolean, marketing: boolean): Granted => ({ analytics, marketing, preferences: false });

describe("lógica del consentimiento", () => {
  it("sin decisión, o con datos rotos, no se concede nada", () => {
    for (const raw of [null, "", "no-json", "{}", '{"marketing":true}', "null"]) expect(grantedFrom(raw), String(raw)).toEqual(choice(false, false));
  });
  it("Google Consent Mode: analítica y publicidad por separado", () => {
    expect(gtagConsent(choice(true, false))).toEqual({ analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
    expect(gtagConsent(choice(false, true))).toEqual({ analytics_storage: "denied", ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" });
  });
  it("borra solo las cookies de lo que no está permitido", () => {
    const names = ["_ga", "_ga_ABC123", "_gid", "_fbp", "_fbc", "_gcl_au", "session", "carrito"];
    expect(cookiesToDelete(names, choice(true, false))).toEqual(["_fbp", "_fbc", "_gcl_au"]);
    expect(cookiesToDelete(names, choice(false, true))).toEqual(["_ga", "_ga_ABC123", "_gid"]);
    expect(cookiesToDelete(names, choice(true, true))).toEqual([]);
  });
  it("borra también en los dominios superiores, donde las fijan Google y Meta", () => {
    const orders = cookieExpirations("_ga", "empresa.app.example.com");
    for (const d of [".empresa.app.example.com", ".app.example.com", ".example.com"]) expect(orders.some((o) => o.endsWith(`domain=${d}`)), d).toBe(true);
    expect(cookieExpirations("_ga", "127.0.0.1")).toHaveLength(1);
  });
  it("la compra del servidor solo va a Meta si el comprador consintió publicidad", () => {
    expect(hadAdConsent({})).toBe(false);
    expect(hadAdConsent({ fbp: null, fbc: null })).toBe(false);
    expect(hadAdConsent({ fbp: "fb.1.1.1" })).toBe(true);
  });
});

describe("los cinco escenarios sobre los clientes de GA4 y Meta", () => {
  let store: Map<string, string>;
  let gtag: ReturnType<typeof vi.fn>;
  let fbq: ReturnType<typeof vi.fn>;
  let server: ReturnType<typeof vi.fn>;
  let deleted: string[];

  beforeEach(() => {
    store = new Map();
    gtag = vi.fn();
    fbq = vi.fn();
    server = vi.fn(async () => ({ ok: true }));
    deleted = [];
    vi.stubGlobal("window", { gtag, fbq, __elephantGa4Id: "G-PRUEBA", location: { href: "https://empresa.example.com/", hostname: "empresa.example.com" }, dispatchEvent: vi.fn() });
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    vi.stubGlobal("document", { get cookie() { return "_ga=1; _fbp=2; session=3"; }, set cookie(v: string) { deleted.push(v.split("=")[0]); } });
    vi.stubGlobal("fetch", server);
  });
  afterEach(() => vi.unstubAllGlobals());

  async function events() {
    const ga = await import("../client/src/lib/ga4/client");
    const meta = await import("../client/src/lib/meta-pixel/client");
    gtag.mockClear();
    fbq.mockClear();
    server.mockClear();
    ga.trackEvent("generate_lead");
    ga.trackPageView("/", "Inicio");
    await meta.trackEvent("Contact");
    return { ga: gtag.mock.calls.filter((c) => c[0] === "event").length, pixel: fbq.mock.calls.filter((c) => c[0] === "track").length, capi: server.mock.calls.length };
  }
  const save = async (g: Granted) => (await import("../client/src/lib/consent")).saveConsent(g);
  const disabled = () => (window as unknown as Record<string, unknown>)["ga-disable-G-PRUEBA"];

  it("1. antes de decidir: ningún evento", async () => {
    expect(await events()).toEqual({ ga: 0, pixel: 0, capi: 0 });
  });
  it("2. rechazar lo opcional: ningún evento y sin cookies opcionales", async () => {
    await save(choice(false, false));
    expect(deleted).toEqual(expect.arrayContaining(["_ga", "_fbp"]));
    expect(deleted).not.toContain("session");
    expect(await events()).toEqual({ ga: 0, pixel: 0, capi: 0 });
  });
  it("3. solo analítica: GA4 sí; ni publicidad ni Meta", async () => {
    await save(choice(true, false));
    expect(gtag).toHaveBeenCalledWith("consent", "update", expect.objectContaining({ analytics_storage: "granted", ad_storage: "denied" }));
    expect(fbq).toHaveBeenCalledWith("consent", "revoke");
    expect(deleted).not.toContain("_ga");
    expect(await events()).toEqual({ ga: 2, pixel: 0, capi: 0 });
  });
  it("4. solo publicidad: Meta sí; sin permiso de analítica", async () => {
    await save(choice(false, true));
    expect(gtag).toHaveBeenCalledWith("consent", "update", expect.objectContaining({ analytics_storage: "denied", ad_storage: "granted" }));
    expect(disabled()).toBe(true);
    expect(await events()).toEqual({ ga: 0, pixel: 1, capi: 1 });
  });
  it("5. retirar un permiso concedido: se avisa al proveedor, se borran sus cookies y no salen más eventos", async () => {
    await save(choice(true, true));
    expect(await events()).toEqual({ ga: 2, pixel: 1, capi: 1 });
    gtag.mockClear();
    deleted.length = 0;
    await save(choice(true, false));
    expect(fbq).toHaveBeenCalledWith("consent", "revoke");
    expect(deleted).toContain("_fbp");
    expect(await events()).toEqual({ ga: 2, pixel: 0, capi: 0 });
    await save(choice(false, false));
    expect(disabled()).toBe(true);
    expect(await events()).toEqual({ ga: 0, pixel: 0, capi: 0 });
    expect(store.has(CONSENT_KEY)).toBe(true);
  });
});
