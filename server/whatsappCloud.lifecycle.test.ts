import { beforeEach, describe, expect, it } from "vitest";
import { decide, type CapabilityGrant } from "./_core/capabilities/model";
import { mergeCapabilities, type CourtesyGrant } from "./_core/courtesy/model";
import { reconcileWhatsappLicence, type LifecycleDeps } from "./whatsappCloud/licenceLifecycle";
import { MAX_META_ACTIONS_PER_HOUR, resetWhatsappLicenceWindow, runWhatsappLicencePass } from "./whatsappCloud/licenceJob";
import { parseHandoffEmails } from "../shared/whatsappCloud";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const grant = (status: CapabilityGrant["status"], source = "subscription:1", validUntil: number | null = null): CapabilityGrant => ({ tenantId: "t", capabilityId: "whatsapp-ai", siteId: "", status, validUntil, source, updatedAt: 1, updatedBy: "x" });
const courtesy = (over: Partial<CourtesyGrant> = {}) => ({ id: 7, tenantId: "t", status: "active", capabilities: ["whatsapp-ai"], endsAt: null, setupPending: false, updatedAt: 1, updatedBy: "x", ...over }) as unknown as CourtesyGrant;
const CONNECTED = { wabaId: "w", accessToken: "tok-test" };
const dec = (grants: CapabilityGrant[]) => decide(grants, "whatsapp-ai", { write: false, now: NOW });

function deps(decision: ReturnType<typeof dec> | Error, creds: Record<string, string> | Error = CONNECTED, over: Partial<LifecycleDeps> = {}) {
  const calls = { unsub: 0, resub: 0, pause: 0, purge: 0, marks: [] as Record<string, string>[] };
  const d: LifecycleDeps = {
    now: () => NOW,
    licence: async () => {
      if (decision instanceof Error) throw decision;
      return decision;
    },
    credentials: async () => {
      if (creds instanceof Error) throw creds;
      return creds;
    },
    mark: async (v) => {
      calls.marks.push(v);
    },
    unsubscribe: async () => {
      calls.unsub++;
      return { ok: true };
    },
    resubscribe: async () => {
      calls.resub++;
    },
    pauseAi: async () => {
      calls.pause++;
    },
    purge: async () => {
      calls.purge++;
    },
    ...over,
  };
  return { d, calls };
}

describe("ciclo de vida de WhatsApp IA según la licencia", () => {
  beforeEach(() => resetWhatsappLicenceWindow());

  it("licencia activa: no toca nada", async () => {
    const { d, calls } = deps(dec([grant("active")]));
    expect(await reconcileWhatsappLicence(d)).toBe("ok");
    expect(calls).toMatchObject({ unsub: 0, pause: 0, purge: 0, marks: [] });
  });

  it("big-elephant: la cortesía sostiene la licencia aunque la fila operator esté cancelada", async () => {
    const merged = mergeCapabilities([grant("cancelled", "operator")], [courtesy()], NOW);
    const { d, calls } = deps(dec(merged));
    expect(await reconcileWhatsappLicence(d)).toBe("ok");
    expect(calls.unsub).toBe(0);
    expect(calls.marks).toEqual([]);
  });

  it("solo lectura dentro de su gracia y pendiente de configurar: no se suspende", async () => {
    for (const s of ["read_only", "pending_setup"] as const) {
      const { d, calls } = deps(dec([grant(s)]));
      expect(await reconcileWhatsappLicence(d)).not.toBe("suspended");
      expect(calls.unsub).toBe(0);
    }
  });

  it("sin licencias (instalación antigua) o sin conexión: sin cambios", async () => {
    const a = deps(dec([]));
    expect(await reconcileWhatsappLicence(a.d)).toBe("ok");
    expect(a.calls.unsub).toBe(0);
    const b = deps(dec([grant("cancelled")]), {});
    expect(await reconcileWhatsappLicence(b.d)).toBe("no_connection");
    expect(b.calls.unsub).toBe(0);
  });

  it.each(["cancelled", "suspended"] as const)("licencia %s: desuscribe, apaga la IA y marca; credenciales intactas", async (s) => {
    const { d, calls } = deps(dec([grant(s)]));
    expect(await reconcileWhatsappLicence(d)).toBe("suspended");
    expect(calls).toMatchObject({ unsub: 1, pause: 1, purge: 0 });
    expect(calls.marks[0].licenceSuspendedAt).toBe(String(NOW));
  });

  it("licencia vencida (concesión temporal caducada): suspende", async () => {
    const { d, calls } = deps(dec([grant("active", "operator", NOW - 1)]));
    expect(await reconcileWhatsappLicence(d)).toBe("suspended");
    expect(calls.unsub).toBe(1);
  });

  it("es idempotente: ya suspendida no repite nada", async () => {
    const { d, calls } = deps(dec([grant("cancelled")]), { ...CONNECTED, licenceSuspendedAt: String(NOW - 1000) });
    expect(await reconcileWhatsappLicence(d)).toBe("already_suspended");
    expect(calls).toMatchObject({ unsub: 0, pause: 0, purge: 0, marks: [] });
  });

  it("recupera al reactivarse: vuelve a suscribir, quita la marca y no enciende la IA", async () => {
    const { d, calls } = deps(dec([grant("active")]), { ...CONNECTED, licenceSuspendedAt: String(NOW - 1000) });
    expect(await reconcileWhatsappLicence(d)).toBe("recovered");
    expect(calls.resub).toBe(1);
    expect(calls.marks).toEqual([{ licenceSuspendedAt: "" }]);
    expect(calls.pause).toBe(0);
  });

  it("la purga está desactivada por defecto y solo actúa si se configura y vence el plazo", async () => {
    const old = String(NOW - 400 * DAY);
    const off = deps(dec([grant("cancelled")]), { ...CONNECTED, licenceSuspendedAt: old });
    expect(await reconcileWhatsappLicence(off.d)).toBe("already_suspended");
    expect(off.calls.purge).toBe(0);
    const early = deps(dec([grant("cancelled")]), { ...CONNECTED, licenceSuspendedAt: String(NOW - 5 * DAY), purgeDays: "30" });
    expect(await reconcileWhatsappLicence(early.d)).toBe("already_suspended");
    const on = deps(dec([grant("cancelled")]), { ...CONNECTED, licenceSuspendedAt: old, purgeDays: "30" });
    expect(await reconcileWhatsappLicence(on.d)).toBe("purged");
    expect(on.calls.purge).toBe(1);
  });

  it("licencia, bóveda o Meta ilegibles: sin cambios", async () => {
    const a = deps(new Error("x"));
    expect(await reconcileWhatsappLicence(a.d)).toBe("unknown_licence");
    const b = deps(dec([grant("cancelled")]), new Error("x"));
    expect(await reconcileWhatsappLicence(b.d)).toBe("retry");
    const c = deps(dec([grant("cancelled")]), CONNECTED, { unsubscribe: async () => ({ ok: false }) });
    expect(await reconcileWhatsappLicence(c.d)).toBe("retry");
    expect(c.calls.marks).toEqual([]);
    expect(a.calls.unsub + b.calls.unsub).toBe(0);
  });

  it("el job limita a 20 acciones sobre Meta por hora", async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < MAX_META_ACTIONS_PER_HOUR + 3; i++) outcomes.push(await runWhatsappLicencePass(deps(dec([grant("cancelled")])).d, NOW));
    expect(outcomes.filter((o) => o === "suspended")).toHaveLength(MAX_META_ACTIONS_PER_HOUR);
    expect(outcomes.filter((o) => o === "deferred")).toHaveLength(3);
    expect(await runWhatsappLicencePass(deps(dec([grant("cancelled")])).d, NOW + 3_600_001)).toBe("suspended");
  });
});

describe("destinatarios de avisos de derivación", () => {
  it("normaliza, deduplica y limita a 5", () => {
    expect(parseHandoffEmails("a@x.es, B@x.es;a@x.es\nc@x.es")).toEqual(["a@x.es", "b@x.es", "c@x.es"]);
    expect(parseHandoffEmails("a@x.es,b@x.es,c@x.es,d@x.es,e@x.es,f@x.es")).toBeNull();
    expect(parseHandoffEmails("mal")).toBeNull();
    expect(parseHandoffEmails("")).toEqual([]);
  });
});
