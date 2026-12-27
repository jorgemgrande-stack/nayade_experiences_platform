/**
 * Cierre de WhatsApp IA: reintento manual de envíos fallidos y vínculo con contactos (CRM). Proveedor de IA y Graph API
 * simulados, tiendas en memoria y datos ficticios: no se contacta con Meta ni con ningún cliente.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));

const { WhatsappService } = await import("./whatsappCloud/service");
const { MemoryWhatsappStore } = await import("./whatsappCloud/store");
const { DEFAULT_WHATSAPP_SETTINGS } = await import("../shared/whatsappCloud");
const { CrmLinkError, createLeadFromWhatsapp, matchContacts, phoneTail } = await import("./whatsappCloud/crmLink");
type CrmPort = import("./whatsappCloud/crmLink").CrmPort;

const NOW = new Date("2026-11-10T21:00:00Z");
const CREDS = { phoneNumberId: "1000000000001", wabaId: "2000000000001", accessToken: "EAAG-token-de-prueba-cierre-0001", appSecret: "secretoappcierre0000000000000000001", verifyToken: "verificacion-cierre-0000000000000001" };

function make(o: { failFirst?: number } = {}) {
  let fails = o.failFirst ?? 0;
  let n = 0;
  const posts: Array<{ to: string; text?: string }> = [];
  const fetch = async (url: string, init: { method: string; body?: string }) => {
    const res = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json });
    if (url.includes("/messages") && init.method === "POST") {
      if (fails > 0) {
        fails--;
        return res(500, { error: { message: "caída simulada", code: 1 } });
      }
      const b = JSON.parse(init.body!);
      posts.push({ to: b.to, text: b.text?.body });
      return res(200, { messages: [{ id: `wamid.OUT${++n}` }] });
    }
    return res(200, { data: [] });
  };
  const store = new MemoryWhatsappStore(() => NOW.getTime());
  const svc = new WhatsappService({
    store,
    credentials: async () => CREDS,
    fetch,
    llm: async () => JSON.stringify({ decision: "handoff", reply: "" }),
    knowledge: async () => "# Negocio",
    companyName: () => "Empresa QA",
    quota: { reserve: async () => true, release: async () => undefined },
    webhookUrl: () => "https://empresa-a.invalid/api/whatsapp/webhook",
    now: () => NOW,
  });
  return { svc, store, posts };
}
async function conversation(k: ReturnType<typeof make>, inboundAgoMs = 60_000) {
  const c = await k.store.ensureConversation(CREDS.phoneNumberId, "34600000101", "Cliente QA");
  await k.store.addInbound(c.id, { wamid: "wamid.IN1", kind: "text", body: "Hola", at: new Date(NOW.getTime() - inboundAgoMs).toISOString() });
  return c.id;
}

describe("reintento manual de un envío fallido", () => {
  it("reenvía el texto una sola vez y deja el intento fallido en el historial", async () => {
    const k = make({ failFirst: 1 });
    const id = await conversation(k);
    await expect(k.svc.reply(id, "Hola, te atendemos", 7)).rejects.toThrow();
    const failed = (await k.store.messages(id, 50)).find((m) => m.status === "failed")!;
    expect(failed.body).toBe("Hola, te atendemos");
    const again = await k.svc.retryFailed(failed.id, 7);
    expect(again.status).toBe("sent");
    expect(k.posts).toEqual([{ to: "34600000101", text: "Hola, te atendemos" }]);
    const all = await k.store.messages(id, 50);
    expect(all.filter((m) => m.direction === "out")).toHaveLength(2);
    // segundo reintento del mismo mensaje: ya salió, no se envía otra vez
    await expect(k.svc.retryFailed(failed.id, 7)).rejects.toThrow(/ya se envió/);
    expect(k.posts).toHaveLength(1);
  });

  it("dos clics a la vez sobre el mismo fallido envían una sola vez (reclamo condicional)", async () => {
    const k = make({ failFirst: 1 });
    const id = await conversation(k);
    await expect(k.svc.reply(id, "Hola, te atendemos", 7)).rejects.toThrow();
    const failed = (await k.store.messages(id, 50)).find((m) => m.status === "failed")!;
    const results = await Promise.allSettled([k.svc.retryFailed(failed.id, 7), k.svc.retryFailed(failed.id, 8)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(k.posts).toHaveLength(1);
    // el intento original sigue como «No entregado» en el historial y solo hay un reenvío
    const out = (await k.store.messages(id, 50)).filter((m) => m.direction === "out");
    expect(out.filter((m) => m.status === "failed")).toHaveLength(1);
    expect(out).toHaveLength(2);
  });

  it("si el reintento reclamado falla, el original vuelve a «No entregado» y se puede reintentar de nuevo", async () => {
    const k = make({ failFirst: 2 });
    const id = await conversation(k);
    await expect(k.svc.reply(id, "Hola, te atendemos", 7)).rejects.toThrow();
    const failed = (await k.store.messages(id, 50)).find((m) => m.status === "failed")!;
    await expect(k.svc.retryFailed(failed.id, 7)).rejects.toThrow();
    expect((await k.store.message(failed.id))!.status).toBe("failed");
    const again = await k.svc.retryFailed(failed.id, 7);
    expect(again.status).toBe("sent");
  });

  it("si el reintento vuelve a fallar queda registrado y no se envía nada", async () => {
    const k = make({ failFirst: 2 });
    const id = await conversation(k);
    await expect(k.svc.reply(id, "Texto", 7)).rejects.toThrow();
    const failed = (await k.store.messages(id, 50)).find((m) => m.status === "failed")!;
    await expect(k.svc.retryFailed(failed.id, 7)).rejects.toThrow();
    expect(k.posts).toHaveLength(0);
    expect((await k.store.messages(id, 50)).filter((m) => m.status === "failed")).toHaveLength(2);
  });

  it("no reintenta fuera de la ventana de 24 h", async () => {
    const k = make({ failFirst: 1 });
    const id = await conversation(k);
    await expect(k.svc.reply(id, "Texto", 7)).rejects.toThrow();
    const failed = (await k.store.messages(id, 50)).find((m) => m.status === "failed")!;
    const late = new WhatsappService({ ...(k.svc as any).d, now: () => new Date(NOW.getTime() + 25 * 3600_000) });
    await expect(late.retryFailed(failed.id, 7)).rejects.toMatchObject({ code: "outside_window" });
    expect(k.posts).toHaveLength(0);
  });

  it("solo reintenta mensajes de salida fallidos y escritos por una persona", async () => {
    const k = make();
    const id = await conversation(k);
    const inboundId = (await k.store.messages(id, 10))[0]!.id;
    await expect(k.svc.retryFailed(inboundId, 7)).rejects.toThrow(/No entregado/);
    const ok = await k.svc.reply(id, "Enviado bien", 7);
    await expect(k.svc.retryFailed(ok.id, 7)).rejects.toThrow(/No entregado/);
    const auto = await k.store.addOutbound(id, { wamid: null, kind: "text", body: "auto", templateName: null, origin: "ai_auto", status: "pending", sentBy: null });
    await k.store.updateMessageStatus(auto, { status: "failed", at: NOW.toISOString(), errorTitle: "x" });
    await expect(k.svc.retryFailed(auto, 7)).rejects.toThrow(/IA no se reintenta/);
    const tpl = await k.store.addOutbound(id, { wamid: null, kind: "template", body: "plantilla", templateName: "a:es", origin: "agent", status: "pending", sentBy: 7 });
    await k.store.updateMessageStatus(tpl, { status: "failed", at: NOW.toISOString(), errorTitle: "x" });
    await expect(k.svc.retryFailed(tpl, 7)).rejects.toThrow(/plantillas/);
    await expect(k.svc.retryFailed(99999, 7)).rejects.toMatchObject({ code: "not_found" });
  });

  it("reintentar no reactiva la IA: la conversación queda con una persona", async () => {
    const k = make({ failFirst: 1 });
    const id = await conversation(k);
    await expect(k.svc.reply(id, "Texto", 7)).rejects.toThrow();
    const failed = (await k.store.messages(id, 50)).find((m) => m.status === "failed")!;
    await k.svc.retryFailed(failed.id, 7);
    expect((await k.store.conversation(id))!.needsHuman).toBe(true);
  });

  it("la respuesta automática sigue apagada por defecto", () => {
    expect(DEFAULT_WHATSAPP_SETTINGS.aiMode).toBe("off");
  });
});

function memoryCrm(seed: { leads?: any[]; clients?: any[] } = {}) {
  const leads = [...(seed.leads ?? [])];
  const clients = [...(seed.clients ?? [])];
  const inserted: any[] = [];
  const port: CrmPort = {
    findByPhoneTail: async (tail) => [...clients.map((c) => ({ ...c, kind: "client" as const, status: null })), ...leads.map((l) => ({ ...l, kind: "lead" as const }))].filter((c) => String(c.phone ?? "").replace(/\D/g, "").endsWith(tail)),
    findByEmail: async (email) => [...clients.map((c) => ({ ...c, kind: "client" as const, status: null })), ...leads.map((l) => ({ ...l, kind: "lead" as const }))].filter((c) => c.email.toLowerCase() === email),
    insertLead: async (l) => {
      inserted.push(l);
      return 900 + inserted.length;
    },
  };
  return { port, inserted };
}

describe("vínculo de la bandeja con contactos (CRM)", () => {
  it("vincula por E.164 completo; sin prefijo es solo coincidencia posible", async () => {
    expect(phoneTail("+34 600-000-101")).toBe("600000101");
    expect(phoneTail("123")).toBe("");
    const { port } = memoryCrm({ clients: [{ id: 5, name: "Ana", email: "ana@example.invalid", phone: "+34 600 000 101" }, { id: 6, name: "Luis", email: "luis@example.invalid", phone: "600 000 101" }] });
    const m = await matchContacts(port, "34600000101");
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ kind: "client", id: 5, confidence: "exact" });
    expect(m[1]).toMatchObject({ id: 6, confidence: "possible" });
    expect(await matchContacts(port, "34699999999")).toEqual([]);
  });

  it("crea un contacto nuevo solo si no existe por teléfono ni por correo", async () => {
    const { port, inserted } = memoryCrm();
    const r = await createLeadFromWhatsapp(port, { waId: "34600000101", customerName: "Cliente QA", email: " Nuevo@Example.invalid " });
    expect(r).toEqual({ created: true, id: 901 });
    expect(inserted[0]).toMatchObject({ name: "Cliente QA", email: "nuevo@example.invalid", phone: "+34600000101", source: "whatsapp" });
  });

  it("no duplica: si el teléfono ya está, devuelve el existente sin insertar", async () => {
    const { port, inserted } = memoryCrm({ leads: [{ id: 3, name: "Luis", email: "luis@example.invalid", phone: "+34 600 000 101", status: "nuevo" }] });
    const r = await createLeadFromWhatsapp(port, { waId: "34600000101", customerName: null, email: "otro@example.invalid" });
    expect(r).toMatchObject({ created: false });
    expect(inserted).toHaveLength(0);
  });

  it("rechaza correos no válidos o ya usados por otro contacto", async () => {
    const { port, inserted } = memoryCrm({ clients: [{ id: 1, name: "Eva", email: "eva@example.invalid", phone: "611111111" }] });
    await expect(createLeadFromWhatsapp(port, { waId: "34600000101", customerName: null, email: "no-es-correo" })).rejects.toBeInstanceOf(CrmLinkError);
    await expect(createLeadFromWhatsapp(port, { waId: "34600000101", customerName: null, email: "EVA@example.invalid" })).rejects.toMatchObject({ code: "conflict" });
    expect(inserted).toHaveLength(0);
  });
});
