import { describe, expect, it } from "vitest";
import { MemoryWhatsappStore } from "./whatsappCloud/store";
import { RETENTION_BATCH, eraseConversation, parseRetentionDays, runRetentionPass, type PrivacyDeps } from "./whatsappCloud/privacy";

const NOW = Date.parse("2026-12-20T10:00:00Z");
const DAY = 86_400_000;

async function seed(store: MemoryWhatsappStore, waId: string, lastDaysAgo: number) {
  const c = await store.ensureConversation("111", waId, "Cliente");
  const conv = store.convs.find((x) => x.id === c.id)!;
  conv.lastMessageAt = new Date(NOW - lastDaysAgo * DAY).toISOString();
  await store.addInbound(c.id, { wamid: `w-${waId}`, kind: "text", body: "hola", timestamp: null } as never);
  await store.addAiLog({ conversationId: c.id, messageId: null, mode: "auto", outcome: "sent", reply: "x", actor: null });
  conv.lastMessageAt = new Date(NOW - lastDaysAgo * DAY).toISOString();
  return c.id;
}

function deps(store: MemoryWhatsappStore, creds: Record<string, string> | Error = {}) {
  const events: Array<{ outcome: string; message: string; actor: string }> = [];
  const d: PrivacyDeps = {
    store,
    now: () => NOW,
    credentials: async () => {
      if (creds instanceof Error) throw creds;
      return creds;
    },
    audit: async (e) => {
      events.push(e);
    },
  };
  return { d, events };
}

describe("privacidad de WhatsApp IA", () => {
  it("el plazo de retención solo admite 30-3650 días; cualquier otro valor es «sin borrado»", () => {
    expect(parseRetentionDays(undefined)).toBe(0);
    expect(parseRetentionDays("")).toBe(0);
    expect(parseRetentionDays("7")).toBe(0);
    expect(parseRetentionDays("99999")).toBe(0);
    expect(parseRetentionDays("abc")).toBe(0);
    expect(parseRetentionDays("90")).toBe(90);
  });

  it("eliminar un contacto borra su conversación, mensajes y registro de IA, y solo los suyos; la auditoría no lleva datos personales", async () => {
    const s = new MemoryWhatsappStore(() => NOW);
    const a = await seed(s, "34600111222", 1);
    const b = await seed(s, "34600333444", 1);
    const { d, events } = deps(s);
    const r = await eraseConversation(d, a, "user:5");
    expect(r).toMatchObject({ deleted: true, messages: 1, aiLog: 1 });
    expect(s.convs.map((c) => c.id)).toEqual([b]);
    expect(s.msgs.every((m) => m.conversationId === b)).toBe(true);
    expect(s.logs.every((l) => l.conversationId === b)).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0].actor).toBe("user:5");
    expect(JSON.stringify(events)).not.toMatch(/34600111222|Cliente|hola/);
    // Repetir sobre una conversación inexistente no falla ni borra nada más
    expect((await eraseConversation(d, a, "user:5")).deleted).toBe(false);
    expect(s.convs).toHaveLength(1);
  });

  it("si el borrado falla, se audita como error sin datos personales y el fallo se propaga", async () => {
    const s = new MemoryWhatsappStore(() => NOW);
    const a = await seed(s, "34600111222", 1);
    s.deleteConversation = async () => {
      throw new Error("fallo de la base de datos");
    };
    const { d, events } = deps(s);
    await expect(eraseConversation(d, a, "user:5")).rejects.toThrow("fallo de la base de datos");
    expect(events).toHaveLength(1);
    expect(events[0].outcome).toBe("error");
    expect(JSON.stringify(events)).not.toMatch(/34600111222|Cliente|hola/);
    expect(s.convs).toHaveLength(1);
  });

  it("retención: sin plazo configurado no borra nada (valor por defecto)", async () => {
    const s = new MemoryWhatsappStore(() => NOW);
    await seed(s, "1", 4000);
    const { d, events } = deps(s, {});
    expect(await runRetentionPass(d)).toEqual({ outcome: "off", conversations: 0 });
    expect(s.convs).toHaveLength(1);
    expect(events).toEqual([]);
  });

  it("retención: con plazo elimina solo lo anterior y deja un evento de auditoría", async () => {
    const s = new MemoryWhatsappStore(() => NOW);
    const old = await seed(s, "1", 200);
    const recent = await seed(s, "2", 10);
    const { d, events } = deps(s, { retentionDays: "90" });
    expect(await runRetentionPass(d)).toEqual({ outcome: "purged", conversations: 1 });
    expect(s.convs.map((c) => c.id)).toEqual([recent]);
    expect(s.convs.some((c) => c.id === old)).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0].actor).toBe("system:retention");
    // Segunda pasada: nada que eliminar y sin evento nuevo
    expect(await runRetentionPass(d)).toEqual({ outcome: "none", conversations: 0 });
    expect(events).toHaveLength(1);
  });

  it("retención: bóveda ilegible no borra y hay un tope por pasada", async () => {
    const s = new MemoryWhatsappStore(() => NOW);
    await seed(s, "1", 500);
    expect((await runRetentionPass(deps(s, new Error("x")).d)).outcome).toBe("unreadable");
    expect(s.convs).toHaveLength(1);
    expect(RETENTION_BATCH).toBe(200);
    expect(await s.expiredConversationIds(new Date(NOW).toISOString(), 1)).toHaveLength(1);
  });
});

describe("confirmación de eliminación de datos del contacto", () => {
  it("la mutación solo corre tras confirmAction afirmativo", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("client/src/pages/admin/commercial/WhatsAppCloud.tsx", "utf8");
    expect(src).not.toMatch(/window\.confirm/);
    expect(src).toMatch(/if \(await confirmAction\(\{ description: t\("whatsappCloud\.conversation\.eraseConfirm"\), destructive: true \}\)\) erase\.mutate\(\{ id, confirm: true \}\)/);
  });
});

describe("licencia no activa en la bandeja", () => {
  it("el compositor se sustituye por un aviso cuando la fase es de solo lectura", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("client/src/pages/admin/commercial/WhatsAppCloud.tsx", "utf8");
    expect(src).toContain('readOnly={phase === "read_only"}');
    expect(src).toMatch(/\{readOnly \? \(/);
  });
});

describe("motivos de la IA diferenciados", () => {
  it("créditos, tope diario, máximo por conversación y horario tienen resultado y texto propios (columna VARCHAR(16))", async () => {
    const { AI_LOG_OUTCOMES, AI_LOG_OUTCOME_LABELS } = await import("../shared/whatsappCloud");
    // Los resultados anteriores siguen cabiendo en VARCHAR(16). `skipped_knowledge` (17) exige la migración 0112 de Knowledge
    // (outcome VARCHAR(32) + columna reason): hasta que esté aplicada, esta parte no puede desplegarse.
    const NEEDS_0112 = new Set(["skipped_knowledge"]);
    for (const o of AI_LOG_OUTCOMES) expect(o.length).toBeLessThanOrEqual(NEEDS_0112.has(o) ? 32 : 16);
    const textos = ["skipped_credits", "skipped_quota", "handoff_limit", "skipped_hours"].map((o) => AI_LOG_OUTCOME_LABELS[o as keyof typeof AI_LOG_OUTCOME_LABELS]);
    expect(new Set(textos).size).toBe(4);
    expect(AI_LOG_OUTCOME_LABELS.skipped_credits).toMatch(/créditos/);
  });
});
