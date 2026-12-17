/** Purga de adjuntos pendientes: solo caducados y sin enviar; nunca los enviados ni los recientes; concurrente y sin carreras con el envío. */
import { describe, it, expect } from "vitest";
import { AttachmentError, AttachmentService, ATTACHMENT_LIMITS, MemoryAttachmentStore } from "./_core/support/attachments";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const T = { id: 1, tenantId: "acme" };
const H = 3600_000;

const boot = () => {
  let now = 1_000_000_000;
  const store = new MemoryAttachmentStore();
  const a = new AttachmentService(store, () => now);
  // una segunda instancia del servicio sobre el MISMO almacén (varias réplicas)
  const b = new AttachmentService(store, () => now);
  return { store, a, b, tick: (ms: number) => (now += ms) };
};

describe("purga de adjuntos pendientes", () => {
  it("no borra lo reciente (el cliente sigue redactando) y borra lo caducado, registro y contenido", async () => {
    const { store, a, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    tick(23 * H);
    expect(await a.purgePending()).toBe(0);
    expect(await store.get(f.id)).not.toBeNull();
    tick(2 * H);
    expect(await a.purgePending()).toBe(1);
    expect(await store.get(f.id)).toBeNull(); // el registro y su contenido ya no existen
    expect(await store.forTicket(1)).toEqual([]);
  });
  it("nunca toca lo ya enviado, aunque sea muy antiguo", async () => {
    const { store, a, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    await a.assertLinkable(1, [f.id], "u");
    await a.link([f.id], 10, false);
    tick(400 * 24 * H);
    expect(await a.purgePending()).toBe(0);
    expect((await store.get(f.id))?.eventId).toBe(10);
    expect(await a.list(1)).toHaveLength(1);
  });
  it("solo purga pendientes caducados cuando hay mezcla de enviados, recientes y caducados", async () => {
    const { store, a, tick } = boot();
    const old = await a.upload(T, { name: "o.png", data: PNG }, "u");
    const sent = await a.upload(T, { name: "s.png", data: PNG }, "u");
    await a.link([sent.id], 5, true);
    tick(25 * H);
    const fresh = await a.upload(T, { name: "f.png", data: PNG }, "u");
    expect(await a.purgePending()).toBe(1);
    expect(await store.get(old.id)).toBeNull();
    expect(await store.get(sent.id)).not.toBeNull();
    expect(await store.get(fresh.id)).not.toBeNull();
  });
  it("varias instancias purgando a la vez: idempotente, sin errores ni dobles borrados", async () => {
    const { store, a, b, tick } = boot();
    for (let i = 0; i < 5; i++) await a.upload(T, { name: `a${i}.png`, data: PNG }, "u");
    tick(26 * H);
    const [x, y, z] = await Promise.all([a.purgePending(), b.purgePending(), a.purgePending()]);
    expect(x + y + z).toBe(5);
    expect(await store.forTicket(1)).toEqual([]);
  });
  it("sin carrera con el envío: un pendiente a punto de caducar ya no se acepta, y uno aceptado no lo borra la purga", async () => {
    const { store, a, b, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    // dentro del margen de caducidad: se rechaza con un mensaje claro
    tick(ATTACHMENT_LIMITS.pendingTtlMs - 5 * 60_000);
    await expect(a.assertLinkable(1, [f.id], "u")).rejects.toThrow(AttachmentError);
    // uno aceptado justo antes del margen: la purga de otra instancia, aunque corra a la vez, no lo borra
    const { a: a2, b: b2, tick: tick2, store: store2 } = boot();
    const g = await a2.upload(T, { name: "g.png", data: PNG }, "u");
    tick2(ATTACHMENT_LIMITS.pendingTtlMs - 15 * 60_000);
    await a2.assertLinkable(1, [g.id], "u");
    tick2(14 * 60_000);
    const [purged] = await Promise.all([b2.purgePending(), a2.link([g.id], 9, false)]);
    expect(purged).toBe(0);
    expect((await store2.get(g.id))?.eventId).toBe(9);
    void store; void b;
  });
});
