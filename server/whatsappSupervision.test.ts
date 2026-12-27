import { describe, expect, it } from "vitest";
import { evaluateWhatsappHealth, type WhatsappHealthInput } from "./whatsappCloud/health";
import { collectWhatsappSupervision, whatsappSupervisionAlerts } from "./controlPlane/whatsappSupervision";

const NOW = Date.parse("2026-12-20T10:00:00Z");
const base = (o: Partial<WhatsappHealthInput> = {}): WhatsappHealthInput => ({
  now: NOW,
  licence: { allowed: true, status: "active" },
  connected: true,
  phoneNumberId: "123456",
  suspendedAt: null,
  aiMode: "auto",
  lastInboundAt: NOW - 60_000,
  lastOutboundAt: NOW - 30_000,
  outboundFailed: 0,
  outboundOkAfterLastFailure: false,
  aiErrors: 0,
  aiOkAfterLastError: false,
  lastAiErrorAt: null,
  credits: { used: 400, limit: 500, source: "platform" },
  ...o,
});

describe("salud de WhatsApp IA por empresa", () => {
  it("empresa sana: sin problemas y créditos en porcentaje", () => {
    const h = evaluateWhatsappHealth(base());
    expect(h.problems).toEqual([]);
    expect(h.connection).toBe("connected");
    expect(h.credits).toMatchObject({ used: 400, limit: 500, percent: 80 });
  });

  it("un fallo suelto o con éxito posterior no es persistente", () => {
    expect(evaluateWhatsappHealth(base({ outboundFailed: 2 })).problems).toEqual([]);
    expect(evaluateWhatsappHealth(base({ outboundFailed: 5, outboundOkAfterLastFailure: true })).problems).toEqual([]);
    expect(evaluateWhatsappHealth(base({ aiErrors: 4, aiOkAfterLastError: true })).problems).toEqual([]);
  });

  it("fallos seguidos sin éxito posterior: envío por Meta y proveedor de IA", () => {
    const h = evaluateWhatsappHealth(base({ outboundFailed: 3, aiErrors: 3, lastAiErrorAt: NOW - 1000 }));
    expect(h.problems.map((p) => p.kind)).toEqual(["meta_sending", "ai_provider"]);
  });

  it("licencia revocada con la conexión aún activa se avisa; suspendida por la licencia no", () => {
    const revoked = { allowed: false as const, status: "cancelled" as const, reason: "x" };
    expect(evaluateWhatsappHealth(base({ licence: revoked })).problems.map((p) => p.kind)).toEqual(["licence_not_applied"]);
    const h = evaluateWhatsappHealth(base({ licence: revoked, suspendedAt: NOW - 1000, outboundFailed: 9 }));
    expect(h.problems).toEqual([]);
    expect(h.connection).toBe("suspended_by_licence");
  });

  it("sin conexión: nada que avisar", () => {
    const h = evaluateWhatsappHealth(base({ connected: false, outboundFailed: 9, aiErrors: 9 }));
    expect(h.connection).toBe("not_connected");
    expect(h.problems).toEqual([]);
  });
});

describe("supervisión desde el plano de control", () => {
  const health = (o: Partial<WhatsappHealthInput>) => evaluateWhatsappHealth(base(o));

  it("avisos sin duplicados: una clave por empresa, causa y día, y con la empresa identificada", () => {
    const rows = [{ tenantId: "acme", name: "Acme SL", health: health({ aiErrors: 3 }) }];
    const a = whatsappSupervisionAlerts(rows, NOW);
    const b = whatsappSupervisionAlerts(rows, NOW + 3_600_000);
    expect(a).toHaveLength(1);
    expect(a[0].facts.key).toBe(b[0].facts.key);
    expect(a[0].facts.key).toBe("whatsapp:acme:ai_provider:2026-12-20");
    expect(a[0].facts.summary).toContain("Acme SL");
    expect(a[0].facts.summary).toContain("acme");
    expect(whatsappSupervisionAlerts(rows, NOW + 86_400_000)[0].facts.key).not.toBe(a[0].facts.key);
    expect(JSON.stringify(a)).not.toMatch(/token|secret/i);
  });

  it("recoge solo empresas con WhatsApp IA y marca las inalcanzables", async () => {
    const bodies: Record<string, unknown> = {
      acme: { whatsapp: health({}) },
      sinwa: { whatsapp: { ...health({ connected: false }), licence: { status: "not_contracted", allowed: false } } },
      nulo: { whatsapp: null },
    };
    const client = { call: async ({ tenantId }: { tenantId: string }) => (tenantId === "caida" ? { status: 502, body: {} } : { status: 200, body: bodies[tenantId] ?? {} }) } as never;
    const v = await collectWhatsappSupervision({
      client,
      listTenants: async () => ["acme", "sinwa", "nulo", "caida"].map((id) => ({ id, status: "active", name: id })),
      operator: "system:test",
    });
    expect(v.available).toBe(true);
    expect(v.companies.map((c) => c.tenantId)).toEqual(["acme"]);
    expect(v.unreachable).toEqual(["caida"]);
    expect((await collectWhatsappSupervision({ client: null, listTenants: async () => [], operator: "x" })).available).toBe(false);
  });
});
