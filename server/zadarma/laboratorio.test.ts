/**
 * Laboratorio de Zadarma (21/12): huecos de cobertura detectados al revisar la integración. Todo con dobles de prueba: ni red,
 * ni cuenta, ni llamadas reales. Complementa (no repite) calls/webhook/scenarios/blockers/protection.
 */
import type { AddressInfo } from "node:net";
import type { Request, Response } from "express";
import express from "express";
import { describe, expect, it } from "vitest";
import { HttpZadarmaClient, ZadarmaError, type ZadarmaFetch } from "./client";
import { CallsService } from "./calls";
import { createZadarmaWebhookRouter, zadarmaWebhookHandlers } from "./httpRoute";
import { NumbersService } from "./numbers";
import { webhookSignatures } from "./signing";
import { callEvent, HOLDER, makeKit, orderOk } from "./testkit";

const KEY = "ci-only-placeholder-not-a-secret-key";
const SECRET = "ci-only-placeholder-not-a-secret-1";

type Answer = { status?: number; body?: unknown; raw?: string } | Error | "hang";
function transport(answer: (n: number) => Answer, opts: { asUser?: string; timeoutMs?: number } = {}) {
  const sent: Array<{ url: string; method: string; headers: Record<string, string>; body?: unknown }> = [];
  const fetch: ZadarmaFetch = (url, init) => {
    sent.push({ url, method: init.method, headers: init.headers, body: init.body });
    const a = answer(sent.length);
    if (a === "hang") {
      return new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("abortada"), { name: "AbortError" }))));
    }
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve({ status: a.status ?? 200, text: async () => a.raw ?? JSON.stringify(a.body ?? { status: "success" }) });
  };
  return { sent, api: new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch, asUser: opts.asUser, timeoutMs: opts.timeoutMs }) };
}

describe("transporte hacia el proveedor (sin guarda)", () => {
  it("sin respuesta a tiempo: error «timeout» e INCIERTO; un corte de red antes de responder no lo es", async () => {
    const t = transport(() => "hang", { timeoutMs: 10 });
    const e = await t.api.balance().catch((x) => x);
    expect(e).toBeInstanceOf(ZadarmaError);
    expect(e).toMatchObject({ kind: "timeout", uncertain: true });
    const down = transport(() => new TypeError("fetch failed"));
    const d = await down.api.balance().catch((x) => x);
    expect(d).toMatchObject({ kind: "unavailable", uncertain: false });
  });
  it("200 con cuerpo que no es JSON: no se da por bueno", async () => {
    const t = transport(() => ({ raw: "<html>mantenimiento</html>" }));
    await expect(t.api.balance()).rejects.toMatchObject({ kind: "unavailable" });
  });
  it("«status: error» con 200: bad_request con el mensaje del proveedor; «solo distribuidor» se distingue", async () => {
    const bad = transport(() => ({ body: { status: "error", message: "Wrong number" } }));
    await expect(bad.api.balance()).rejects.toMatchObject({ kind: "bad_request", providerMessage: "Wrong number" });
    const reseller = transport(() => ({ status: 403, body: { status: "error", message: "Forbidden: reseller only" } }));
    await expect(reseller.api.resellerInfo()).rejects.toMatchObject({ kind: "not_distributor" });
  });
  it("la firma viaja en la cabecera como «clave:firma» y el secreto no aparece en la URL, el cuerpo ni los errores", async () => {
    const t = transport(() => ({ status: 401, body: { status: "error", message: "Wrong signature" } }));
    const e = await t.api.balance().catch((x) => x);
    expect(e).toMatchObject({ kind: "auth" });
    expect(t.sent[0].headers.Authorization.startsWith(`${KEY}:`)).toBe(true);
    expect(t.sent[0].headers.Authorization).not.toContain(SECRET);
    expect(t.sent[0].url).not.toContain(SECRET);
    expect(String(e.message) + String(e.providerMessage)).not.toContain(SECRET);
    const post = transport(() => ({ body: { status: "success", menu_id: "1" } }));
    await post.api.createIvr();
    expect(String(post.sent[0].body ?? "")).not.toContain(SECRET);
  });
  it("en nombre de un cliente del distribuidor: user_id en las lecturas de la cuenta y NO en las del distribuidor", async () => {
    const t = transport(() => ({ body: { status: "success", balance: 3, currency: "EUR" } }), { asUser: "777" });
    await t.api.balance();
    await t.api.resellerInfo();
    expect(t.sent[0].url).toContain("user_id=777");
    expect(t.sent[1].url).not.toContain("user_id");
  });
});

describe("lecturas normalizadas del proveedor", () => {
  it("saldo, tarifa (sin tarifa = null), numeraciones y extensiones nulas o vacías no rompen", async () => {
    const t = transport((n) => ({
      body: [
        { status: "success", balance: "12.5", currency: "EUR" },
        { status: "success", info: {} },
        { status: "success", info: [{ number: "34910000011", status: "on", monthly_fee: "2.5", stop_date: null, autorenew: "true", receive_sms: 0, sip: "100" }] },
        { status: "success" },
      ][n - 1],
    }));
    expect(await t.api.balance()).toEqual({ balance: 12.5, currency: "EUR" });
    expect(await t.api.tariff()).toBeNull();
    expect(await t.api.listNumbers()).toEqual([expect.objectContaining({ e164: "+34910000011", status: "on", monthlyFee: 2.5, autorenew: true, receiveSms: false, sip: "100", stopDate: null })]);
    expect(await t.api.listNumbers()).toEqual([]);
  });
  it("estadísticas: con centralita se unen por hora y destino con el coste; sin pareja, coste 0; sin centralita valen las generales", async () => {
    const general = [{ id: "g1", callstart: "2026-12-12 10:00:00", to: "34699000111", billseconds: 30, billcost: 0.05, currency: "EUR", disposition: "answered", from: "100" }];
    const pbx = [
      { call_id: "p1", callstart: "2026-12-12 10:00:00", clid: "100", destination: "34699000111", seconds: 30, disposition: "answered" },
      { call_id: "p2", callstart: "2026-12-12 11:00:00", clid: "34600111222", destination: "34910000011", seconds: 0, disposition: "no answer" },
    ];
    const withPbx = transport((n) => ({ body: n === 1 ? { status: "success", stats: general } : { status: "success", stats: pbx } }));
    const rows = await withPbx.api.statistics(new Date(Date.UTC(2026, 11, 12)), new Date(Date.UTC(2026, 11, 13)));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "p1", direction: "out", cost: 0.05, currency: "EUR", disposition: "answered" });
    expect(rows[1]).toMatchObject({ id: "p2", direction: "in", cost: 0, disposition: "missed" });
    const onlyGeneral = transport((n) => ({ body: n === 1 ? { status: "success", stats: general } : { status: "success", stats: [] } }));
    const g = await onlyGeneral.api.statistics(new Date(Date.UTC(2026, 11, 12)), new Date(Date.UTC(2026, 11, 13)));
    expect(g).toEqual([expect.objectContaining({ id: "g1", seconds: 30, cost: 0.05 })]);
  });
});

async function company() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await orderOk(k, "3001", "34910000011");
  return k;
}
const res = () => {
  const r: any = { code: 0, body: undefined, status(c: number) { r.code = c; return r; }, json(b: unknown) { r.body = b; return r; }, type() { return r; }, send(b: unknown) { r.body = b; return r; }, end() { return r; } };
  return r as Response & { code: number; body: any };
};
const req = (body: unknown, signature?: string) => ({ body, query: {}, headers: signature ? { signature } : {} }) as unknown as Request;
const DID = "34910000011";

describe("avisos: casos límite del receptor", () => {
  it("evento sin fórmula de firma, cuerpo vacío o no-objeto: 401 y no se guarda nada (aunque la firma «cuadre»)", async () => {
    const k = await company();
    const h = zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => true });
    const secret = (await k.deps.webhookSecret())!;
    for (const body of [{ event: "SPEECH_RECOGNITION", pbx_call_id: "z1" }, {}, "texto", null, [1, 2]]) {
      const r = res();
      await h.post(req(body, webhookSignatures("NOTIFY_START", callEvent("NOTIFY_START", "z1", { caller_id: "1", called_did: DID }), secret)[0]), r, () => {});
      expect(r.code).toBe(401);
    }
    expect(await k.store.calls({ limit: 10 })).toHaveLength(0);
  });
  it("un fallo al guardar devuelve 500 (Zadarma puede reintentar) y el reintento se aplica una sola vez", async () => {
    const k = await company();
    const h = zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => true });
    const body = callEvent("NOTIFY_START", "retry1", { caller_id: "34600111222", called_did: DID });
    const signature = webhookSignatures("NOTIFY_START", body, (await k.deps.webhookSecret())!)[0];
    k.store.failNextEffect = true;
    const first = res();
    await h.post(req(body, signature), first, () => {});
    expect(first.code).toBe(500);
    expect(JSON.stringify(first.body)).not.toContain("escritura");
    const outcomes: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = res();
      await h.post(req(body, signature), r, () => {});
      expect(r.code).toBe(200);
      outcomes.push(r.body.outcome);
    }
    expect(outcomes).toEqual(["applied", "duplicate"]);
    expect(await k.store.calls({ limit: 10 })).toHaveLength(1);
  });
  it("cuenta desconectada: los avisos se rechazan (sin secreto); al reconectar con la misma clave vuelven a entrar y el historial se conserva", async () => {
    const k = makeKit({ distributor: false });
    const svc = new NumbersService(k.deps);
    await svc.connectExistingAccount({ userKey: KEY, userSecret: SECRET });
    await orderOk(k, "3001", DID);
    const h = zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => true });
    const send = async (id: string) => {
      const body = callEvent("NOTIFY_START", id, { caller_id: "34600111222", called_did: DID });
      const r = res();
      await h.post(req(body, webhookSignatures("NOTIFY_START", body, SECRET)[0]), r, () => {});
      return r.code;
    };
    expect(await send("a1")).toBe(200);
    await svc.disconnectAccount("user:1");
    expect(await send("a2")).toBe(401);
    await svc.connectExistingAccount({ userKey: KEY, userSecret: SECRET });
    expect(await send("a3")).toBe(200);
    expect((await k.store.calls({ limit: 10 })).map((c) => c.key).sort()).toEqual(["a1", "a3"]);
  });
});

describe("avisos por HTTP real: formato, handshake y límite de uso", () => {
  async function serve(perIpMinute?: number) {
    const k = await company();
    const app = express();
    app.use(createZadarmaWebhookRouter({ deps: () => k.deps, licensed: async () => true, perIpMinute }));
    const server = await new Promise<import("node:http").Server>((ok) => { const s = app.listen(0, "127.0.0.1", () => ok(s)); });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/zadarma/webhook`;
    return { k, url, close: () => new Promise((ok) => server.close(ok)) };
  }
  it("formulario urlencoded firmado: entra; el handshake GET devuelve el valor; superado el límite por IP responde 429 y no guarda", async () => {
    const s = await serve(3);
    try {
      const body = callEvent("NOTIFY_START", "h1", { caller_id: "34600111222", called_did: DID });
      const sig = webhookSignatures("NOTIFY_START", body, (await s.k.deps.webhookSecret())!)[0];
      const form = new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)]));
      const ok = await fetch(s.url, { method: "POST", headers: { signature: sig, "content-type": "application/x-www-form-urlencoded" }, body: form });
      expect(ok.status).toBe(200);
      const echo = await fetch(`${s.url}?zd_echo=abc123`);
      expect(await echo.text()).toBe("abc123");
      const third = await fetch(s.url, { method: "POST", headers: { signature: "mala", "content-type": "application/x-www-form-urlencoded" }, body: form });
      expect(third.status).toBe(401);
      const over = await fetch(s.url, { method: "POST", headers: { signature: sig, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(Object.entries(callEvent("NOTIFY_START", "h2", { caller_id: "1", called_did: DID })).map(([k, v]) => [k, String(v)])) });
      expect(over.status).toBe(429);
      expect((await s.k.store.calls({ limit: 10 })).map((c) => c.key)).toEqual(["h1"]);
    } finally {
      await s.close();
    }
  });
});

describe("llamadas: datos vacíos, salientes y desconexión", () => {
  it("un aviso posterior con campos vacíos no borra lo ya conocido", async () => {
    const k = await company();
    const calls = new CallsService(k.deps);
    await calls.handle(callEvent("NOTIFY_START", "e1", { caller_id: "34600111222", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_INTERNAL", "e1", { caller_id: "", called_did: DID, internal: "100" }));
    const [c] = await calls.list({});
    expect(c).toMatchObject({ from: "34600111222", did: DID, state: "ringing", extensions: ["100"] });
  });
  it("saliente sin contestar no es «perdida» (solo lo son las entrantes), y un evento desconocido o sin identificador se ignora", async () => {
    const k = await company();
    const calls = new CallsService(k.deps);
    await calls.handle(callEvent("NOTIFY_OUT_START", "s1", { internal: "100", destination: "34699000111" }));
    await calls.handle(callEvent("NOTIFY_OUT_END", "s1", { internal: "100", destination: "34699000111", duration: 0, disposition: "busy" }));
    expect((await calls.list({ missedOnly: true }))).toHaveLength(0);
    expect((await calls.list({}))[0]).toMatchObject({ direction: "out", missed: false, disposition: "busy" });
    expect(await calls.handle({ event: "NOTIFY_RARO", pbx_call_id: "q" })).toBe("ignored");
    expect(await calls.handle({ event: "NOTIFY_START" })).toBe("ignored");
    expect(await calls.handle({ pbx_call_id: "q" })).toBe("ignored");
  });
  it("sin cuenta conectada: el historial se lee, pero pedir la grabación da «no disponible» (no un fallo interno)", async () => {
    const k = makeKit({ distributor: false });
    await new NumbersService(k.deps).connectExistingAccount({ userKey: KEY, userSecret: SECRET });
    await orderOk(k, "3001", DID);
    const calls = new CallsService(k.deps);
    await calls.handle(callEvent("NOTIFY_START", "d1", { caller_id: "34600111222", called_did: DID }));
    await calls.handle(callEvent("NOTIFY_END", "d1", { caller_id: "34600111222", called_did: DID, duration: 9, disposition: "answered", is_recorded: "1", call_id_with_rec: "rec-1" }));
    await new NumbersService(k.deps).disconnectAccount("user:1");
    expect(await calls.list({})).toHaveLength(1);
    await expect(calls.recording("d1")).rejects.toMatchObject({ name: "ZadarmaServiceError", code: "unavailable" });
  });
});
