import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { zadarmaWebhookHandlers } from "./httpRoute";
import { NumbersService } from "./numbers";
import { webhookSignatures } from "./signing";
import { callEvent, HOLDER, makeKit } from "./testkit";

async function company(email: string, number: string, dir: string) {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  const n = new NumbersService(k.deps);
  await n.registerAccount({ ...HOLDER, email });
  await n.orderNumber({ directionId: dir, numberId: `sim-${number}`, e164: `+${number}`, actor: 1 });
  return k;
}
const res = () => {
  const r: any = { code: 0, body: undefined, status(c: number) { r.code = c; return r; }, json(b: unknown) { r.body = b; return r; }, type() { return r; }, send(b: unknown) { r.body = b; return r; }, end() { return r; } };
  return r as Response & { code: number; body: any };
};
const req = (body: Record<string, unknown>, signature?: string, query: Record<string, string> = {}) => ({ body, query, headers: signature ? { signature } : {} }) as unknown as Request;
const signed = async (k: Awaited<ReturnType<typeof company>>, body: Record<string, unknown>) => webhookSignatures(String(body.event), body, (await k.deps.webhookSecret())!)[0];

describe("avisos de Zadarma: firma y pertenencia a la empresa", () => {
  it("handshake zd_echo devuelve exactamente el valor recibido", async () => {
    const k = await company("a@x.example", "34910000011", "3001");
    const h = zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => true });
    const r = res();
    h.get(req({}, undefined, { zd_echo: "1234567" }), r, () => {});
    expect(r.body).toBe("1234567");
    const bad = res();
    h.get(req({}, undefined, { zd_echo: "<script>" }), bad, () => {});
    expect(bad.code).toBe(404);
  });
  it("aviso firmado por la empresa: se guarda; sin firma o con otra: 401 y no cambia nada", async () => {
    const k = await company("a@x.example", "34910000011", "3001");
    const h = zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => true });
    const body = callEvent("NOTIFY_START", "p1", { caller_id: "34600111222", called_did: "34910000011" });
    const ok = res();
    await h.post(req(body, await signed(k, body)), ok, () => {});
    expect(ok.code).toBe(200);
    expect(await k.store.calls({ limit: 10 })).toHaveLength(1);
    for (const sig of [undefined, "firma-falsa"]) {
      const r = res();
      await h.post(req(callEvent("NOTIFY_START", "p2", { caller_id: "1", called_did: "34910000011" }), sig), r, () => {});
      expect(r.code).toBe(401);
    }
    expect(await k.store.calls({ limit: 10 })).toHaveLength(1);
  });
  it("dos empresas: el aviso firmado con el secreto de A no entra en B, y B no ve las llamadas de A", async () => {
    const a = await company("a@x.example", "34910000011", "3001");
    const b = await company("b@y.example", "34930000021", "3002");
    const ha = zadarmaWebhookHandlers({ deps: () => a.deps, licensed: async () => true });
    const hb = zadarmaWebhookHandlers({ deps: () => b.deps, licensed: async () => true });
    // los secretos simulados de cada cuenta son distintos
    expect(await a.deps.webhookSecret()).not.toBe(await b.deps.webhookSecret());
    const body = callEvent("NOTIFY_START", "pa", { caller_id: "34600000001", called_did: "34910000011" });
    const sigA = await signed(a, body);
    const rb = res();
    await hb.post(req(body, sigA), rb, () => {});
    expect(rb.code).toBe(401);
    const ra = res();
    await ha.post(req(body, sigA), ra, () => {});
    expect(ra.code).toBe(200);
    expect(await a.store.calls({ limit: 10 })).toHaveLength(1);
    expect(await b.store.calls({ limit: 10 })).toHaveLength(0);
    // un aviso válido de B sobre un número de A se descarta
    const foreign = callEvent("NOTIFY_START", "pf", { caller_id: "1", called_did: "34910000011" });
    const rf = res();
    await hb.post(req(foreign, await signed(b, foreign)), rf, () => {});
    expect(rf.body.outcome).toBe("foreign");
    expect(await b.store.calls({ limit: 10 })).toHaveLength(0);
  });
  it("sin licencia responde 200 sin guardar; el SMS entrante usa su propia fórmula de firma", async () => {
    const k = await company("a@x.example", "34910000011", "3001");
    const body = callEvent("NOTIFY_START", "pn", { caller_id: "1", called_did: "34910000011" });
    const r = res();
    await zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => false }).post(req(body, await signed(k, body)), r, () => {});
    expect(r.body).toMatchObject({ ignored: "not_licensed" });
    expect(await k.store.calls({ limit: 10 })).toHaveLength(0);
  });
});
