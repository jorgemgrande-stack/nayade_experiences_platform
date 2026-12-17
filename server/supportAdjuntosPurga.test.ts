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
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 10, false, "u");
    tick(400 * 24 * H);
    expect(await a.purgePending()).toBe(0);
    expect((await store.get(f.id))?.eventId).toBe(10);
    expect(await a.list(1)).toHaveLength(1);
  });
  it("solo purga pendientes caducados cuando hay mezcla de enviados, recientes y caducados", async () => {
    const { store, a, tick } = boot();
    const old = await a.upload(T, { name: "o.png", data: PNG }, "u");
    const sent = await a.upload(T, { name: "s.png", data: PNG }, "u");
    await a.reserve(1, [sent.id], "u");
    await a.link([sent.id], 5, true, "u");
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
  it("reserva explícita: lo reservado sobrevive a la purga aunque ya sea antiguo, y se enlaza sin carreras", async () => {
    const { store, a, b, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    tick(ATTACHMENT_LIMITS.pendingTtlMs - 1000); // casi caducado, pero válido
    await a.reserve(1, [f.id], "u");
    tick(2000); // ahora ya es «antiguo»: sin reserva sería purgable
    expect(await b.purgePending()).toBe(0); // la reserva lo protege, sin depender de ningún margen
    expect(await a.link([f.id], 9, false, "u")).toBe(1);
    expect((await store.get(f.id))?.eventId).toBe(9);
  });
  it("un pendiente caducado se rechaza con un error claro (expired) y no se pierde nada más", async () => {
    const { a, tick } = boot();
    const f = await a.upload(T, { name: "informe.png", data: PNG }, "u");
    tick(ATTACHMENT_LIMITS.pendingTtlMs + 1000);
    await expect(a.reserve(1, [f.id], "u")).rejects.toMatchObject({ code: "expired", message: expect.stringContaining("informe.png") });
  });
  it("dos envíos simultáneos con el mismo adjunto: solo uno lo reserva; liberar lo devuelve; el enlace exige la reserva propia", async () => {
    const { store, a, b } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    const r = await Promise.allSettled([a.reserve(1, [f.id], "u"), b.reserve(1, [f.id], "u")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await a.link([f.id], 5, false, "otro")).toBe(0); // otra persona no puede enlazarlo
    await a.release([f.id], "u"); // el envío falló: se libera
    await b.reserve(1, [f.id], "u");
    expect(await b.link([f.id], 6, false, "u")).toBe(1);
    expect(await a.link([f.id], 7, true, "u")).toBe(0); // un segundo enlace no lo reasigna
    expect((await store.get(f.id))?.eventId).toBe(6);
  });
  it("todo o nada: si uno de los adjuntos no es reservable, ninguno queda reservado", async () => {
    const { store, a, tick } = boot();
    const f1 = await a.upload(T, { name: "1.png", data: PNG }, "u");
    tick(ATTACHMENT_LIMITS.pendingTtlMs + 1000);
    const f2 = await a.upload(T, { name: "2.png", data: PNG }, "u");
    await expect(a.reserve(1, [f2.id, f1.id], "u")).rejects.toThrow(AttachmentError);
    expect((await store.get(f2.id))?.reservedBy).toBeNull();
  });
  it("si el envío se interrumpe sin liberar, la reserva caduca y la purga puede actuar después", async () => {
    const { store, a, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    tick(ATTACHMENT_LIMITS.pendingTtlMs - 1000);
    await a.reserve(1, [f.id], "u"); // el proceso muere aquí
    tick(ATTACHMENT_LIMITS.reserveMs + ATTACHMENT_LIMITS.pendingTtlMs);
    expect(await a.purgePending()).toBe(1);
    expect(await store.get(f.id)).toBeNull();
  });
});
