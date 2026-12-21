/**
 * Laboratorio de privacidad de WhatsApp IA (datos 100 % sintéticos, reloj simulado, sin red ni base de datos):
 * retención con límites exactos, pérdida parcial ante errores, aislamiento entre dos empresas con almacenes
 * independientes, auditoría sin datos personales y política «desactivada por defecto» del job.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MemoryWhatsappStore } from "./whatsappCloud/store";
import { RETENTION_BATCH, RETENTION_MAX_DAYS, RETENTION_MIN_DAYS, eraseConversation, parseRetentionDays, runRetentionPass, type PrivacyDeps } from "./whatsappCloud/privacy";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-21T10:00:00Z");
let now = T0;

async function seed(store: MemoryWhatsappStore, waId: string, lastDaysAgo: number, name = "Cliente Ficticio") {
  const c = await store.ensureConversation("5550000", waId, name);
  await store.addInbound(c.id, { wamid: `w-${waId}`, kind: "text", body: "mensaje ficticio", timestamp: null } as never);
  await store.addAiLog({ conversationId: c.id, messageId: null, mode: "auto", outcome: "sent", reply: "respuesta ficticia", actor: null });
  store.convs.find((x) => x.id === c.id)!.lastMessageAt = new Date(T0 - lastDaysAgo * DAY).toISOString();
  return c.id;
}

function deps(store: MemoryWhatsappStore, creds: Record<string, string> = {}) {
  const events: Array<{ outcome: string; message: string; actor: string }> = [];
  const d: PrivacyDeps = { store, now: () => now, credentials: async () => creds, audit: async (e) => void events.push(e) };
  return { d, events };
}

describe("privacidad · retención con reloj simulado", () => {
  it("límites exactos del plazo: 29 días = sin borrado, 30 y 3650 válidos, 3651 = sin borrado, decimales y negativos descartados", () => {
    expect([RETENTION_MIN_DAYS, RETENTION_MAX_DAYS]).toEqual([30, 3650]);
    for (const [v, want] of [["29", 0], ["30", 30], ["3650", 3650], ["3651", 0], ["30.5", 0], ["-30", 0], ["0", 0], [null, 0]] as const) expect(parseRetentionDays(v)).toBe(want);
  });

  it("al avanzar el reloj cae lo que cruza el plazo, ni antes ni después", async () => {
    now = T0;
    const s = new MemoryWhatsappStore(() => now);
    const c80 = await seed(s, "1", 80);
    const c89 = await seed(s, "2", 89);
    const { d } = deps(s, { retentionDays: "90" });
    expect((await runRetentionPass(d)).outcome).toBe("none"); // nada pasa de 90 días
    now = T0 + 2 * DAY; // c89 tiene ahora 91 días y c80 82
    expect(await runRetentionPass(d)).toEqual({ outcome: "purged", conversations: 1 });
    expect(s.convs.map((c) => c.id)).toEqual([c80]);
    expect(c89).not.toBe(c80);
    now = T0 + 11 * DAY; // c80 tiene 91 días
    expect(await runRetentionPass(d)).toEqual({ outcome: "purged", conversations: 1 });
    expect(s.convs).toHaveLength(0);
    expect(s.msgs).toHaveLength(0);
    expect(s.logs).toHaveLength(0);
    now = T0;
  });

  it("plazo inválido, no configurado o bóveda con valor basura: no se borra nada aunque haya datos antiquísimos", async () => {
    now = T0;
    const s = new MemoryWhatsappStore(() => now);
    await seed(s, "1", 5000);
    for (const retentionDays of [undefined, "", "abc", "7", "99999"]) {
      const { d, events } = deps(s, retentionDays === undefined ? {} : { retentionDays });
      expect(await runRetentionPass(d)).toEqual({ outcome: "off", conversations: 0 });
      expect(events).toEqual([]);
    }
    expect(s.convs).toHaveLength(1);
  });

  it("tope por pasada: con más de 200 vencidas se borran 200 y el resto espera a la siguiente", async () => {
    now = T0;
    const s = new MemoryWhatsappStore(() => now);
    for (let i = 0; i < RETENTION_BATCH + 5; i++) await seed(s, `w${i}`, 400);
    const { d } = deps(s, { retentionDays: "90" });
    expect((await runRetentionPass(d)).conversations).toBe(RETENTION_BATCH);
    expect(s.convs).toHaveLength(5);
    expect((await runRetentionPass(d)).conversations).toBe(5);
  });

  it("pérdida parcial: si una conversación falla, las demás se borran, lo borrado se audita y la que falló se conserva entera", async () => {
    now = T0;
    const s = new MemoryWhatsappStore(() => now);
    const ids = [await seed(s, "1", 300), await seed(s, "2", 300), await seed(s, "3", 300)];
    const real = s.deleteConversation.bind(s);
    s.deleteConversation = async (id: number) => {
      if (id === ids[1]) throw new Error("fallo inyectado de prueba");
      return real(id);
    };
    const { d, events } = deps(s, { retentionDays: "90" });
    const r = await runRetentionPass(d);
    expect(r).toEqual({ outcome: "purged", conversations: 2, failed: 1 });
    expect(s.convs.map((c) => c.id)).toEqual([ids[1]]);
    expect(s.msgs.every((m) => m.conversationId === ids[1])).toBe(true);
    expect(s.logs.every((l) => l.conversationId === ids[1])).toBe(true);
    expect(events.map((e) => e.outcome).sort()).toEqual(["error", "ok"]);
    expect(JSON.stringify(events)).not.toMatch(/fallo inyectado|Cliente Ficticio|mensaje ficticio/);
    // el reintento de la siguiente pasada elimina la que quedó
    s.deleteConversation = real;
    expect(await runRetentionPass(d)).toEqual({ outcome: "purged", conversations: 1 });
    expect(s.convs).toHaveLength(0);
  });

  it("si la auditoría de error también falla, la retención no se interrumpe", async () => {
    now = T0;
    const s = new MemoryWhatsappStore(() => now);
    const ids = [await seed(s, "1", 300), await seed(s, "2", 300)];
    const real = s.deleteConversation.bind(s);
    s.deleteConversation = async (id: number) => (id === ids[0] ? Promise.reject(new Error("x")) : real(id));
    const { d } = deps(s, { retentionDays: "90" });
    d.audit = async (e) => {
      if (e.outcome === "error") throw new Error("auditoría caída");
    };
    expect(await runRetentionPass(d)).toMatchObject({ outcome: "purged", conversations: 1, failed: 1 });
  });
});

describe("privacidad · separación entre empresas (dos almacenes independientes)", () => {
  it("borrar el mismo número de conversación en la empresa A no toca nada de la empresa B", async () => {
    now = T0;
    const A = new MemoryWhatsappStore(() => now);
    const B = new MemoryWhatsappStore(() => now);
    const idA = await seed(A, "34600000001", 1, "Contacto A");
    const idB = await seed(B, "34600000001", 1, "Contacto B"); // mismo wa_id y mismo id interno (1) en otra empresa
    expect(idA).toBe(idB);
    const a = deps(A);
    const b = deps(B);
    expect((await eraseConversation(a.d, idA, "user:1")).deleted).toBe(true);
    expect(B.convs).toHaveLength(1);
    expect(B.msgs).toHaveLength(1);
    expect(B.logs).toHaveLength(1);
    expect(b.events).toEqual([]);
    expect(JSON.stringify(a.events)).not.toMatch(/34600000001|Contacto A|mensaje ficticio/);
  });

  it("la retención de A (con plazo) no borra B (sin plazo), y viceversa", async () => {
    now = T0;
    const A = new MemoryWhatsappStore(() => now);
    const B = new MemoryWhatsappStore(() => now);
    await seed(A, "1", 400);
    await seed(B, "1", 400);
    expect((await runRetentionPass(deps(A, { retentionDays: "90" }).d)).outcome).toBe("purged");
    expect((await runRetentionPass(deps(B, {}).d)).outcome).toBe("off");
    expect(A.convs).toHaveLength(0);
    expect(B.convs).toHaveLength(1);
  });

  it("eliminación individual: un fallo del almacén se audita sin datos personales, se propaga y no pierde nada", async () => {
    now = T0;
    const s = new MemoryWhatsappStore(() => now);
    const id = await seed(s, "34600000009", 1, "Contacto Nueve");
    s.deleteConversation = async () => Promise.reject(new Error("caída de base de datos 34600000009"));
    const { d, events } = deps(s);
    await expect(eraseConversation(d, id, "user:7")).rejects.toThrow();
    expect(events).toEqual([{ outcome: "error", message: expect.stringContaining("revertido"), actor: "user:7" }]);
    expect(JSON.stringify(events)).not.toMatch(/34600000009|Contacto Nueve|mensaje ficticio/);
    expect(s.convs).toHaveLength(1);
    expect(s.msgs).toHaveLength(1);
    expect(s.logs).toHaveLength(1);
  });
});

describe("privacidad · el job de retención sigue desactivado por defecto y declarado", () => {
  it("flag por defecto apagado, política por empresa y registro en la lista de jobs", () => {
    const index = readFileSync("server/_core/index.ts", "utf8");
    const line = index.split("\n").find((l) => l.includes('name: "whatsapp-retention"'))!;
    expect(line).toMatch(/flag: "whatsapp_retention_enabled"/);
    expect(line).toMatch(/def: false/);
    expect(readFileSync("server/_core/tenantRegistry/jobPolicy.ts", "utf8")).toMatch(/"whatsapp-retention": \{ mode: "per-tenant"/);
    expect(readFileSync("server/whatsappCloud/retentionJob.ts", "utf8")).toMatch(/DESACTIVADA por defecto/);
  });
});
