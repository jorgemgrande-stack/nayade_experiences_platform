import { describe, expect, it } from "vitest";
import { HttpZadarmaClient, type ZadarmaFetch } from "./client";
import { PILOT_READ_ALLOWLIST, PilotBlockedError, isPilotAllowed, makeRedactor, readOnlyFetch, runPilotReadOnly, shapeOf } from "./pilotReadOnly";

const KEY = "ci-only-placeholder-not-a-secret-key01";
const SECRET = "ci-only-placeholder-not-a-secret-sec01";

describe("lista de operaciones permitidas", () => {
  it("permite solo GET exactos de la lista", () => {
    for (const p of PILOT_READ_ALLOWLIST) expect(isPilotAllowed("GET", p)).toBe(true);
    for (const p of PILOT_READ_ALLOWLIST) for (const m of ["POST", "PUT", "DELETE"]) expect(isPilotAllowed(m, p)).toBe(false);
  });
  it("bloquea los GET con efecto o con secretos, y cualquier ruta desconocida", () => {
    for (const p of [
      "/v1/request/callback/", "/v1/request/checknumber/", "/v1/webrtc/get_key/", "/v1/reseller/users/api_key/", "/v1/pbx/internal/100/password/",
      "/v1/pbx/record/request/", "/v1/direct_numbers/available/1/", "/v1/sms/send/", "/v1/direct_numbers/order/", "/v1/reseller/users/topup/",
      "/v1/info/balance", "/v1/info/balance/x", "/v1/INFO/balance/", "/v1/pbx/internal/100/info/x/", "/v1/pbx/internal/abc/info/", "/v1/pbx/internal/1234567/status/", "/v1/pbx/internal/100/status", "/v1/pbx/internal/100/recording/", "/v1/pbx/internal/100/callerid/", "/v1/pbx/internal/recording/", "/v1/sip/callerid/", "/v1/pbx/internal/100/status/../password/", "/v1/reseller/users/find/", "/v1/sms/senderid/", "/pbx/ext_lines/", "//v1/info/balance/",
    ]) expect(isPilotAllowed("GET", p), p).toBe(false);
  });
  it("extensión: solo GET de status/info con id numérico", () => {
    for (const p of ["/v1/pbx/internal/100/status/", "/v1/pbx/internal/100/info/"]) {
      expect(isPilotAllowed("GET", p)).toBe(true);
      for (const m of ["POST", "PUT", "DELETE", "PATCH", "HEAD"]) expect(isPilotAllowed(m, p), m + p).toBe(false);
    }
  });
  it("ninguna ruta de la lista tiene efecto conocido", () => {
    for (const p of PILOT_READ_ALLOWLIST) expect(p).not.toMatch(/password|api_key|get_key|request|record|send|order|topup|create|registration/);
  });
});

describe("transporte de solo lectura", () => {
  const ok: ZadarmaFetch = async () => ({ status: 200, text: async () => "{}" });
  it("rechaza otro destino, cuerpos y métodos antes de enviar", async () => {
    let sent = 0;
    const f = readOnlyFetch(async (u, i) => { sent++; return ok(u, i); });
    await expect(f("https://otro.example/v1/info/balance/", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f("https://api.zadarma.com@otro.example/v1/info/balance/", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f("https://api.zadarma.com/v1/info/balance/", { method: "POST", headers: {}, body: "a=1" })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f("https://api.zadarma.com/v1/request/callback/?from=1&to=2", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f("https://api.zadarma.com/v1/info/balance/%2e%2e/x", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    expect(sent).toBe(0);
    await expect(f("https://api.zadarma.com/v1/info/balance/", { method: "GET", headers: {} })).resolves.toMatchObject({ status: 200 });
    expect(sent).toBe(1);
  });
  it("aunque el cliente lo pida, una operación con efecto no sale", async () => {
    let sent = 0;
    const client = new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch: readOnlyFetch(async (u, i) => { sent++; return ok(u, i); }) });
    await expect(client.callback("100", "+34600000000")).rejects.toMatchObject({ kind: "unavailable" });
    await expect(client.sendSms(["+34600000000"], "x")).rejects.toBeTruthy();
    expect(sent).toBe(0);
  });
});

describe("transporte: rutas de extensión", () => {
  it("rechaza query, hash, cuerpo y método distinto de GET", async () => {
    let sent = 0;
    const f = readOnlyFetch(async () => { sent++; return { status: 200, text: async () => "{}" }; });
    const b = "https://api.zadarma.com/v1/pbx/internal/100/info/";
    await expect(f(b + "?x=1", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f(b + "#h", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f(b, { method: "GET", headers: {}, body: "a=1" })).rejects.toBeInstanceOf(PilotBlockedError);
    for (const m of ["POST", "PUT", "DELETE"]) await expect(f(b, { method: m, headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    await expect(f("https://api.zadarma.com/v1/pbx/internal/100/info/x/", { method: "GET", headers: {} })).rejects.toBeInstanceOf(PilotBlockedError);
    expect(sent).toBe(0);
  });
});

describe("informe sin datos sensibles", () => {
  it("la forma conserva campos y tipos, no valores", () => {
    expect(shapeOf({ status: "success", balance: 0.4, currency: "EUR", list: [{ a: 1 }, { a: 2 }] })).toEqual({ status: "string", balance: "number", currency: "string", list: ["n=2", { a: "number" }] });
  });
  it("oculta claves, correos y números", () => {
    const r = makeRedactor([KEY, SECRET]);
    const s = r(`fallo con ${KEY} y ${SECRET}: a@b.com +34 600 000 000`);
    expect(s).not.toContain(KEY);
    expect(s).not.toContain(SECRET);
    expect(s).toContain("[correo]");
    expect(s).toContain("[número]");
  });
});

describe("ejecución completa con respuestas simuladas", () => {
  const body = (path: string): unknown => {
    if (path === "/v1/info/balance/") return { status: "success", balance: 0.4, currency: "EUR" };
    if (path === "/v1/tariff/") return { status: "success", info: { tariff_name: "Standard", is_active: true, cost: 0, currency: "EUR", user_id: 12345 } };
    if (path === "/v1/direct_numbers/") return { status: "success", info: [] };
    if (path === "/v1/reseller/account/info/") return { status: "error", message: "Reseller access is not allowed" };
    if (path === "/v1/pbx/internal/100/status/") return { status: "success", pbx_id: 98765, number: "100", is_online: true };
    if (path === "/v1/pbx/internal/100/info/") return { status: "success", pbx_id: 98765, caller_id: "+34911222333", record_store: false, record_email: "" };
    if (path === "/v1/pbx/webhooks/") return { status: "success", url: "https://hooks.example/secret-path", sms: 0 };
    return { status: "success" };
  };
  it("consulta solo lo permitido, anota rechazos, no filtra claves y bloquea el control", async () => {
    const seen: Array<{ method: string; path: string; auth: string }> = [];
    const fetch: ZadarmaFetch = async (url, init) => {
      const path = new URL(url).pathname;
      seen.push({ method: init.method, path, auth: init.headers.Authorization ?? "" });
      const b = body(path) as any;
      return { status: b.status === "error" ? 400 : 200, text: async () => JSON.stringify(b) };
    };
    const rep = await runPilotReadOnly({ key: KEY, secret: SECRET, fetch, limits: { perMinute: 100, statisticsPerMinute: 10 }, sleep: async () => {} });
    expect(seen.every((s) => s.method === "GET" && isPilotAllowed(s.method, s.path))).toBe(true);
    expect(seen.some((s) => s.path === "/v1/request/callback/")).toBe(false);
    expect(rep.requestsSent).toBe(seen.length);
    const by = Object.fromEntries(rep.results.map((r) => [r.id, r]));
    expect(by["auth-saldo"]).toMatchObject({ outcome: "ok", facts: { saldo: 0.4, moneda: "EUR" } });
    expect(by["reseller-cuenta"]).toMatchObject({ outcome: "rechazada" });
    expect(by["extension-100-estado"]).toMatchObject({ outcome: "ok", facts: { online: true } });
    expect(by["extension-100-ajustes"]).toMatchObject({ outcome: "ok", facts: { callerid_configurado: true, grabacion_activa: false, grabacion_correo_configurado: false } });
    expect(by["centralita-hooks"]!.facts).toMatchObject({ url_configurado: true, sms_configurado: false });
    expect(JSON.stringify(rep)).not.toMatch(/911222333|hooks\.example|98765/);
    expect(by["bloqueo-prueba"]).toMatchObject({ outcome: "bloqueada" });
    expect(rep.idCandidates).toContain("/v1/tariff/.info.user_id");
    const text = JSON.stringify(rep);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("12345");
  });
  it("respeta el límite de estadísticas de la cuenta", async () => {
    const fetch: ZadarmaFetch = async () => ({ status: 200, text: async () => JSON.stringify({ status: "success", stats: [] }) });
    const rep = await runPilotReadOnly({ key: KEY, secret: SECRET, fetch, limits: { perMinute: 100, statisticsPerMinute: 1 }, sleep: async () => {} });
    const stats = rep.results.filter((r) => r.path.startsWith("/v1/statistics/"));
    expect(stats.map((r) => r.outcome).sort()).toEqual(["error", "ok"].sort().reverse().sort());
  });
});

describe("respuesta real de una cuenta que no es distribuidor", () => {
  it("«Forbidden: reseller only» se reconoce como falta de acceso de distribuidor", async () => {
    const f: ZadarmaFetch = async () => ({ status: 403, text: async () => JSON.stringify({ status: "error", message: "Forbidden: reseller only" }) });
    const c = new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch: f });
    await expect(c.resellerInfo()).rejects.toMatchObject({ kind: "not_distributor" });
  });
});
