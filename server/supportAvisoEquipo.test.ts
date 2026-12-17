/** Fase 2: la respuesta de la empresa avisa al equipo UNA vez por turno (no por cada mensaje) y nunca a la empresa. */
import { describe, it, expect } from "vitest";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";

const mk = () => {
  let now = 1_000;
  const told: Array<{ id: number; kind: string; n: number }> = [];
  const svc = new TicketService(new MemoryTicketStore(), async () => true, () => ++now, async (t, kind, n) => void told.push({ id: t.id, kind, n }));
  return { svc, told };
};
const CUST = "customer:acme/lucia@example.com";
const mine = (told: Array<{ kind: string }>) => told.filter((x) => x.kind === "customer_reply");

describe("aviso al equipo cuando responde la empresa", () => {
  it("el primer mensaje del turno avisa; los siguientes sin respuesta del equipo no repiten", async () => {
    const { svc, told } = mk();
    const t = await svc.create({ tenantId: "acme", title: "No carga", description: "x", requester: "lucia@example.com" }, CUST);
    expect(mine(told)).toHaveLength(0); // el alta ya tiene su propio aviso «received»
    await svc.comment(t.id, "Respuesta del equipo", "operator:sara", { tenantId: "acme" });
    await svc.comment(t.id, "Ya lo he probado", CUST, { tenantId: "acme" });
    expect(mine(told)).toHaveLength(1);
    await svc.comment(t.id, "Sigue igual", CUST, { tenantId: "acme" });
    expect(mine(told)).toHaveLength(1);
    await svc.comment(t.id, "Otra respuesta del equipo", "operator:sara", { tenantId: "acme" });
    await svc.comment(t.id, "Gracias, ahora sí", CUST, { tenantId: "acme" });
    expect(mine(told)).toHaveLength(2);
  });
  it("una nota interna del equipo nunca avisa ni la escribe la empresa", async () => {
    const { svc, told } = mk();
    const t = await svc.create({ tenantId: "acme", title: "No carga", description: "x", requester: "lucia@example.com" }, CUST);
    await svc.comment(t.id, "nota", "operator:sara", { tenantId: "acme", internal: true });
    expect(mine(told)).toHaveLength(0);
  });
  it("un fallo del notificador no pierde el mensaje de la empresa", async () => {
    const svc = new TicketService(new MemoryTicketStore(), async () => true, Date.now, async (_t, kind) => { if (kind === "customer_reply") throw new Error("boom"); });
    const t = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, CUST);
    await svc.comment(t.id, "equipo", "operator:sara", { tenantId: "acme" });
    const evs = await svc.comment(t.id, "mensaje", CUST, { tenantId: "acme" });
    expect(evs.some((e) => e.comment === "mensaje")).toBe(true);
  });
});

describe("colas por responsable", () => {
  it("«Sin asignar» y «Mis tickets» filtran en el servidor, no sobre la página cargada", async () => {
    const { svc } = mk();
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) ids.push((await svc.create({ tenantId: "acme", title: `t${i}`, description: "x", requester: null }, CUST)).id);
    await svc.assign(ids[0], "operator:sara", "operator:root");
    await svc.assign(ids[1], "operator:ana", "operator:root");
    expect((await svc.list({ unassigned: true })).items.map((t) => t.id).sort()).toEqual([ids[2], ids[3]].sort());
    expect((await svc.list({ assignee: "operator:sara" })).items.map((t) => t.id)).toEqual([ids[0]]);
    expect((await svc.list({ unassigned: true, limit: 1 })).total).toBe(2);
    await svc.setStatus(ids[2], "closed", "operator:root");
    expect((await svc.list({ unassigned: true, active: true })).items.map((t) => t.id)).toEqual([ids[3]]);
  });
});
