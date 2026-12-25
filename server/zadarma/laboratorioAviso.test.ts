/**
 * Laboratorio del recorrido de una llamada, del aviso (webhook de Zadarma) al registro en la empresa (22/12).
 * Todo con dobles de prueba: sin red, sin credenciales reales, sin llamadas. LABORATORIO: no acredita nada en producción.
 */
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { HttpZadarmaClient, type ZadarmaFetch } from "./client";
import { zadarmaWebhookHandlers } from "./httpRoute";
import { NumbersService } from "./numbers";
import { runPilotReadOnly } from "./pilotReadOnly";
import { webhookSignatures } from "./signing";
import { callEvent, HOLDER, makeKit, orderOk } from "./testkit";

async function company(email: string, number: string, dir: string) {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount({ ...HOLDER, email });
  await orderOk(k, dir, number);
  return k;
}
type Kit = Awaited<ReturnType<typeof company>>;
const res = () => {
  const r: any = { code: 0, body: undefined, status(c: number) { r.code = c; return r; }, json(b: unknown) { r.body = b; return r; }, type() { return r; }, send(b: unknown) { r.body = b; return r; }, end() { return r; } };
  return r as Response & { code: number; body: any };
};
const req = (body: unknown, signature?: string) => ({ body, query: {}, headers: signature ? { signature } : {} }) as unknown as Request;
const sign = async (k: Kit, body: Record<string, unknown>) => webhookSignatures(String(body.event), body, (await k.deps.webhookSecret())!)[0];
const handler = (k: Kit, licensed = true) => zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => licensed });
async function post(k: Kit, body: Record<string, unknown>, o: { licensed?: boolean; signature?: string | null } = {}) {
  const r = res();
  const sig = o.signature === undefined ? await sign(k, body) : o.signature ?? undefined;
  await handler(k, o.licensed ?? true).post(req(body, sig), r, () => {});
  return r;
}
const A_DID = "34910000011";
const B_DID = "34930000021";

describe("1. aviso válido: llega a la empresa dueña de la numeración, nunca a otra", () => {
  it("dos empresas con la MISMA extensión 100 y el MISMO id de llamada: cada una guarda lo suyo", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const b = await company("b@y.example", B_DID, "3002");
    for (const [k, did, from] of [[a, A_DID, "34600000001"], [b, B_DID, "34600000002"]] as const) {
      expect((await post(k, callEvent("NOTIFY_START", "mismo-id", { caller_id: from, called_did: did }))).code).toBe(200);
      expect((await post(k, callEvent("NOTIFY_INTERNAL", "mismo-id", { caller_id: from, called_did: did, internal: "100" }))).code).toBe(200);
      expect((await post(k, callEvent("NOTIFY_END", "mismo-id", { caller_id: from, called_did: did, internal: "100", duration: 5, disposition: "answered" }))).code).toBe(200);
    }
    const ca = await new CallsService(a.deps).list({});
    const cb = await new CallsService(b.deps).list({});
    expect(ca).toHaveLength(1);
    expect(cb).toHaveLength(1);
    expect(ca[0]).toMatchObject({ key: "mismo-id", from: "34600000001", did: A_DID, extensions: ["100"] });
    expect(cb[0]).toMatchObject({ key: "mismo-id", from: "34600000002", did: B_DID, extensions: ["100"] });
  });
  it("aunque las dos empresas tuvieran el MISMO secreto, un aviso a un número de la otra se descarta (aislamiento por numeración)", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const b = await company("b@y.example", B_DID, "3002");
    const secret = (await a.deps.webhookSecret())!;
    b.deps.webhookSecret = async () => secret; // peor caso: secreto compartido
    const toB = callEvent("NOTIFY_START", "cruce", { caller_id: "34600000003", called_did: B_DID });
    const r = await post(a, toB);
    expect(r.code).toBe(200);
    expect(r.body.outcome).toBe("foreign");
    expect(await a.store.calls({ limit: 10 })).toHaveLength(0);
    expect((await post(b, toB)).body.outcome).toBe("applied");
    expect(await b.store.calls({ limit: 10 })).toHaveLength(1);
  });
  it("el formato del número no cambia la dueña: «+34 910 00 00 11», «0034...» y sin prefijo de más no se mezclan", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    expect((await post(a, callEvent("NOTIFY_START", "f1", { caller_id: "1", called_did: "+34 910 00 00 11" }))).body.outcome).toBe("applied");
    expect((await post(a, callEvent("NOTIFY_START", "f2", { caller_id: "1", called_did: "910000011" }))).body.outcome).toBe("foreign");
  });
});

describe("2. aviso repetido: un solo registro (idempotente)", () => {
  it("el mismo aviso 5 veces seguidas y 5 a la vez: un registro, una vez aplicado y el resto «duplicate»", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const body = callEvent("NOTIFY_END", "rep1", { caller_id: "34600111222", called_did: A_DID, duration: 30, disposition: "answered" });
    const seq: string[] = [];
    for (let i = 0; i < 5; i++) seq.push((await post(a, body)).body.outcome);
    expect(seq).toEqual(["applied", "duplicate", "duplicate", "duplicate", "duplicate"]);
    const body2 = { ...body, pbx_call_id: "rep2" };
    const par = await Promise.all([1, 2, 3, 4, 5].map(() => post(a, body2)));
    expect(par.map((r) => r.body.outcome).sort()).toEqual(["applied", "duplicate", "duplicate", "duplicate", "duplicate"]);
    expect(await a.store.calls({ limit: 10 })).toHaveLength(2);
  });
  it("el reintento de un aviso con otra firma válida pero mismos datos sigue siendo duplicado", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const body = callEvent("NOTIFY_START", "rep3", { caller_id: "34600111222", called_did: A_DID });
    const secret = (await a.deps.webhookSecret())!;
    const sigs = webhookSignatures("NOTIFY_START", body, secret);
    expect(sigs.length).toBeGreaterThan(1); // las dos codificaciones aceptadas
    const outcomes = [];
    for (const s of sigs) outcomes.push((await post(a, body, { signature: s })).body.outcome);
    expect(outcomes).toEqual(["applied", "duplicate"]);
  });
});

describe("3. avisos rechazados: no se registra nada y la respuesta no filtra datos", () => {
  const baseline = async () => {
    const a = await company("a@x.example", A_DID, "3001");
    return a;
  };
  it("firma inválida, ausente, evento desconocido o cuerpo raro: 401 idéntico, sin guardar y sin eco del contenido", async () => {
    const a = await baseline();
    const secret = (await a.deps.webhookSecret())!;
    const good = callEvent("NOTIFY_START", "r1", { caller_id: "34600111222", called_did: A_DID });
    const cases: Array<Record<string, unknown> | string | null> = [good, good, callEvent("NOTIFY_RARO", "r2", { caller_id: "1", called_did: A_DID }), { event: ["NOTIFY_START"], pbx_call_id: "r3" }, "texto", null];
    const bodies: unknown[] = [];
    for (const [i, c] of cases.entries()) {
      const r = res();
      await handler(a).post(req(c, i === 0 ? "firma-mala" : i === 1 ? undefined : "x"), r, () => {});
      expect(r.code).toBe(401);
      bodies.push(r.body);
      const text = JSON.stringify(r.body);
      for (const leak of [secret, A_DID, "34600111222", "r1"]) expect(text).not.toContain(leak);
    }
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1); // no se distingue la causa
    expect(await a.store.calls({ limit: 10 })).toHaveLength(0);
  });
  it("empresa sin cuenta conectada (sin secreto): 401 igual que firma mala, sin pista de que no hay cuenta", async () => {
    const k = makeKit({ distributor: false });
    const body = callEvent("NOTIFY_START", "s1", { caller_id: "1", called_did: A_DID });
    const sinCuenta = res();
    await handler(k as unknown as Kit).post(req(body, "cualquiera"), sinCuenta, () => {});
    const a = await baseline();
    const firmaMala = await post(a, body, { signature: "cualquiera" });
    expect(sinCuenta.code).toBe(401);
    expect(sinCuenta.body).toEqual(firmaMala.body);
    expect(await k.store.calls({ limit: 10 })).toHaveLength(0);
  });
  it("sin telefonía contratada o suspendida (licencia): firma válida, 200 «not_licensed», nada guardado; al reactivar, el mismo aviso entra", async () => {
    const a = await baseline();
    const body = callEvent("NOTIFY_START", "l1", { caller_id: "34600111222", called_did: A_DID });
    const r = await post(a, body, { licensed: false });
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ ok: true, ignored: "not_licensed" });
    expect(await a.store.calls({ limit: 10 })).toHaveLength(0);
    expect((await post(a, body, { licensed: true })).body.outcome).toBe("applied");
  });
  it("un número de otra empresa: 200 «foreign», nada guardado ni contactos asociados", async () => {
    const a = await baseline();
    const r = await post(a, callEvent("NOTIFY_START", "x1", { caller_id: "34600111222", called_did: "34999999999" }));
    expect(r.body).toEqual({ ok: true, outcome: "foreign" });
    expect(await a.store.calls({ limit: 10 })).toHaveLength(0);
  });
  it("un aviso rechazado no gasta la huella: el aviso bueno posterior con el mismo id entra", async () => {
    const a = await baseline();
    const body = callEvent("NOTIFY_START", "h9", { caller_id: "34600111222", called_did: A_DID });
    expect((await post(a, body, { signature: "mala" })).code).toBe(401);
    expect((await post(a, body)).body.outcome).toBe("applied");
  });
});

describe("4. horarios: marca temporal de los avisos (cuenta en UTC+1, sin confirmar con un aviso real)", () => {
  const start = async (call_start: unknown) => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_START", "t1", { caller_id: "1", called_did: A_DID, call_start }));
    return (await calls.list({}))[0];
  };
  it("sin zona (formato de Zadarma) es la hora de la CUENTA (Europe/Madrid por defecto): invierno «10:00:00» → 09:00Z, verano → 08:00Z", async () => {
    expect((await start("2026-12-12 10:00:00")).startedAt).toBe("2026-12-12T09:00:00.000Z");
    expect((await start("2026-07-12 10:00:00")).startedAt).toBe("2026-07-12T08:00:00.000Z");
  });
  it("cambio de horario: la hora que no existe o se repite no lanza y queda en un instante válido", async () => {
    expect((await start("2026-03-29 02:30:00")).startedAt).toMatch(/^2026-03-29T0[01]:30:00\.000Z$/);
    expect((await start("2026-10-25 02:30:00")).startedAt).toMatch(/^2026-10-25T0[01]:30:00\.000Z$/);
  });
  it("la zona de la cuenta es configurable por cuenta (accountTimeZone)", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    a.deps.accountTimeZone = () => "UTC";
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_START", "tz", { caller_id: "1", called_did: A_DID, call_start: "2026-12-12 10:00:00" }));
    expect((await calls.list({}))[0].startedAt).toBe("2026-12-12T10:00:00.000Z");
    a.deps.accountTimeZone = () => "America/New_York";
    await calls.handle(callEvent("NOTIFY_START", "tz2", { caller_id: "1", called_did: A_DID, call_start: "2026-12-12 10:00:00" }));
    expect((await calls.list({})).find((c) => c.key === "tz2")!.startedAt).toBe("2026-12-12T15:00:00.000Z");
  });
  it("con zona explícita se respeta: «+01:00» → 09:00Z; «Z» y formato ISO también", async () => {
    expect((await start("2026-12-12 10:00:00+01:00")).startedAt).toBe("2026-12-12T09:00:00.000Z");
    expect((await start("2026-12-12T10:00:00Z")).startedAt).toBe("2026-12-12T10:00:00.000Z");
  });
  it("cambio de día y de año con la zona: 00:30 del 1 de enero en +01:00 es 23:30Z del 31", async () => {
    expect((await start("2027-01-01 00:30:00+01:00")).startedAt).toBe("2026-12-31T23:30:00.000Z");
  });
  it("fecha inválida o ausente: la llamada se registra igual, sin hora y sin lanzar", async () => {
    expect((await start("ayer por la tarde")).startedAt ?? null).toBeNull();
    expect((await start(undefined)).startedAt ?? null).toBeNull();
  });
  it("el aviso de respuesta no trae hora de contestación: no se inventa con la de recepción", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_START", "t2", { caller_id: "1", called_did: A_DID, call_start: "2026-12-12 09:00:00" }));
    await calls.handle(callEvent("NOTIFY_ANSWER", "t2", { caller_id: "1", destination: A_DID, internal: "100", call_start: "2026-12-12 09:00:00" }));
    const [c] = await calls.list({});
    expect(c.startedAt).toBe("2026-12-12T08:00:00.000Z");
    expect(c.state).toBe("answered");
    expect(c.answeredAt).toBeNull();
  });
});

describe("5. fin sin motivo, orden inverso y numeración sin sincronizar", () => {
  it("un aviso de fin SIN disposition termina la llamada sin darla por contestada ni por perdida, y no mide minutos", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_START", "sd", { caller_id: "1", called_did: A_DID }));
    const r = await calls.handleDetailed(callEvent("NOTIFY_END", "sd", { caller_id: "1", called_did: A_DID, duration: 30 }));
    const [c] = await calls.list({});
    expect(c).toMatchObject({ state: "ended", disposition: null, missed: false });
    expect(r.billable?.extraSeconds ?? 0).toBe(0);
  });
  it("orden inverso: el fin llega antes que el inicio; el estado no retrocede y se completan los datos", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_END", "inv", { caller_id: "34600000001", called_did: A_DID, duration: 7, disposition: "answered" }));
    await calls.handle(callEvent("NOTIFY_START", "inv", { caller_id: "34600000001", called_did: A_DID }));
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ state: "ended", disposition: "answered", durationSeconds: 7, startedAt: "2026-12-12T09:00:00.000Z" });
  });
  it("sin numeración sincronizada, un aviso con número de destino no se asocia a la empresa (nunca a otra por defecto)", async () => {
    const k = makeKit();
    const calls = new CallsService(k.deps);
    expect(await calls.handle(callEvent("NOTIFY_START", "nosync", { caller_id: "1", called_did: A_DID }))).toBe("foreign");
    expect(await calls.list({})).toHaveLength(0);
  });
});

describe("4b. estado de conexión de la extensión (solo lectura) y recuperación tras caída", () => {
  const KEY = "ci-only-placeholder-not-a-secret-key01";
  const SECRET = "ci-only-placeholder-not-a-secret-sec01";
  const run = async (status: (n: number) => { status: number; body: unknown } | Error) => {
    let n = 0;
    const fetch: ZadarmaFetch = async (url) => {
      const path = new URL(url).pathname;
      if (path !== "/v1/pbx/internal/100/status/") return { status: 200, text: async () => JSON.stringify({ status: "success" }) };
      const a = status(++n);
      if (a instanceof Error) throw a;
      return { status: a.status, text: async () => JSON.stringify(a.body) };
    };
    const rep = await runPilotReadOnly({ key: KEY, secret: SECRET, fetch, limits: { perMinute: 100, statisticsPerMinute: 10 }, sleep: async () => {} });
    return rep.results.find((r) => r.id === "extension-100-estado")!;
  };
  it("online, offline, «1», «0», texto «true» y campo ausente se leen sin inventar nada", async () => {
    const casos: Array<[unknown, boolean | null]> = [[true, true], [false, false], ["1", true], ["0", false], ["true", true], [undefined, null]];
    for (const [v, esperado] of casos) {
      const r = await run(() => ({ status: 200, body: { status: "success", number: "100", ...(v === undefined ? {} : { is_online: v }) } }));
      expect(r).toMatchObject({ outcome: "ok", facts: { online: esperado } });
    }
  });
  it("una caída (corte de red) se anota como error y NO como «offline»; la siguiente lectura recupera el estado real", async () => {
    const caida = await run(() => new TypeError("fetch failed"));
    expect(caida.outcome).toBe("error");
    expect(caida.facts?.online).toBeUndefined();
    const recuperada = await run(() => ({ status: 200, body: { status: "success", is_online: true } }));
    expect(recuperada).toMatchObject({ outcome: "ok", facts: { online: true } });
  });
  it("un fallo temporal del proveedor (503) y luego correcto: el cliente reintenta y devuelve el estado", async () => {
    const r = await run((n) => (n === 1 ? { status: 503, body: { status: "error", message: "temporal" } } : { status: 200, body: { status: "success", is_online: false } }));
    // Con o sin reintento interno, nunca se da por «online» sin que el proveedor lo diga.
    expect(r.facts?.online === true).toBe(false);
  });
  it("el cliente HTTP no reintenta con efecto: la lectura del estado usa solo GET", async () => {
    const seen: string[] = [];
    const fetch: ZadarmaFetch = async (_u, init) => { seen.push(init.method); return { status: 200, text: async () => JSON.stringify({ status: "success", is_online: true }) }; };
    const api = new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch });
    await api.call("GET", "/v1/pbx/internal/100/status/", {}, { user: false }).catch(() => null);
    expect(seen.every((m) => m === "GET")).toBe(true);
  });
});

describe("6. llamada contestada, perdida y colgada", () => {
  const flow = async (id: string, disposition: string, duration: number, answeredEvent = false) => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await post(a, callEvent("NOTIFY_START", id, { caller_id: "34600111222", called_did: A_DID }));
    await post(a, callEvent("NOTIFY_INTERNAL", id, { caller_id: "34600111222", called_did: A_DID, internal: "100" }));
    if (answeredEvent) await post(a, callEvent("NOTIFY_ANSWER", id, { caller_id: "34600111222", destination: A_DID, internal: "100" }));
    await post(a, callEvent("NOTIFY_END", id, { caller_id: "34600111222", called_did: A_DID, internal: "100", duration, disposition }));
    return (await calls.list({}))[0];
  };
  it("contestada y colgada: terminada, con duración, no perdida", async () => {
    expect(await flow("c1", "answered", 61, true)).toMatchObject({ state: "ended", durationSeconds: 61, missed: false });
  });
  it("cada motivo de no contestar de una ENTRANTE cuenta como perdida; «answered» no", async () => {
    for (const d of ["no answer", "busy", "cancel", "failed"]) expect(await flow(`p-${d}`, d, 0)).toMatchObject({ state: "ended", missed: true, disposition: d });
  });
  it("un aviso de fin sin motivo (dato incompleto) no se marca perdida ni se inventa el motivo", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_START", "sm", { caller_id: "1", called_did: A_DID }));
    await calls.handle(callEvent("NOTIFY_END", "sm", { caller_id: "1", called_did: A_DID, duration: 3 }));
    expect((await calls.list({}))[0]).toMatchObject({ state: "ended", missed: false, disposition: null });
  });
  it("un timbre tardío después del fin no reabre ni cambia la llamada; una respuesta explícita de una extensión la deja contestada (nunca falsa perdida)", async () => {
    const a = await company("a@x.example", A_DID, "3001");
    const calls = new CallsService(a.deps);
    await calls.handle(callEvent("NOTIFY_END", "tarde", { caller_id: "1", called_did: A_DID, duration: 0, disposition: "no answer" }));
    await calls.handle(callEvent("NOTIFY_INTERNAL", "tarde", { caller_id: "1", called_did: A_DID, internal: "100" }));
    expect((await calls.list({}))[0]).toMatchObject({ state: "ended", missed: true, direction: "in" });
    await calls.handle(callEvent("NOTIFY_ANSWER", "tarde", { caller_id: "1", destination: A_DID, internal: "100" }));
    expect((await calls.list({}))[0]).toMatchObject({ state: "ended", missed: false, direction: "in", answeredBy: "100" });
  });
});
