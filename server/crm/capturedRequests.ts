/**
 * Alta en el CRM central de una oportunidad captada por la recepcionista de la empresa operadora (ver
 * server/centralLeads). Mismo circuito que una solicitud de la web: cuelga de un lead, que sigue su ciclo normal.
 *
 *  - Idempotente por (empresa, solicitud de origen): reintentos y conciliaciones repetidas no crean nada más.
 *  - Lead abierto con el mismo correo o teléfono: se reutiliza y solo se rellenan campos vacíos.
 */
import crypto from "node:crypto";
import { CAPTURE_ORIGINS, type CapturedLead } from "../centralLeads/channel";
import { isPlaceholderEmail } from "../../shared/placeholderEmail";
import type { CrmService } from "./service";
import { DuplicateKeyError, type CrmStore } from "./store";
import { CrmError, type Lead, type LeadRequest } from "./types";

export const CAPTURE_AUTHOR = "system:recepcion";
const SCAN_LIMIT = 5000;
/** Lo captado hace más de esto entra en el CRM sin aviso: recuperar el histórico no inunda de correos al equipo. */
const NOTIFY_WINDOW_MS = 48 * 60 * 60 * 1000;
const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/** Mismo número aunque uno lleve prefijo internacional y el otro no (últimas 9 cifras). */
const samePhone = (a: string | null | undefined, b: string | null | undefined) => {
  const x = digits(a);
  const y = digits(b);
  return x.length >= 9 && y.length >= 9 && x.slice(-9) === y.slice(-9);
};

export function captureKey(c: Pick<CapturedLead, "tenantId" | "leadId">): string {
  const h = crypto.createHash("sha256").update(`captured:${c.tenantId}:${c.leadId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export class CapturedRequestService {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private d: { store: CrmStore; crm: CrmService; now?: () => number; onCreated?: (r: LeadRequest) => void | Promise<void> }) {}

  /** En serie dentro del proceso: dos envíos simultáneos no crean dos leads. */
  receive(c: CapturedLead): Promise<{ outcome: "created" | "replayed"; request: LeadRequest }> {
    const run = this.chain.catch(() => undefined).then(() => this.receiveLocked(c));
    this.chain = run;
    return run;
  }

  private async byKey(key: string) {
    return (await this.d.store.list("leadRequests", { idempotencyKey: key }, { limit: 1 }))[0] ?? null;
  }

  private async receiveLocked(c: CapturedLead) {
    const key = captureKey(c);
    const replay = await this.byKey(key);
    if (replay) return { outcome: "replayed" as const, request: replay };

    const origin = CAPTURE_ORIGINS[c.source];
    const lead = await this.leadFor(c, origin);
    const message = [c.message, [c.conversation, `solicitud #${c.leadId} de ${c.tenantId}`].filter(Boolean).join(" · ")].filter(Boolean).join("\n").slice(0, 4000);
    let request: LeadRequest;
    for (let attempt = 0; ; attempt++) {
      try {
        request = await this.d.store.insert("leadRequests", {
          leadId: lead.id,
          reference: "SOL-" + Array.from(crypto.randomBytes(8), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join(""),
          type: "contact",
          status: "pending",
          sector: null,
          message,
          configuration: null,
          interest: null,
          preferredTime: null,
          sourcePage: origin,
          utm: null,
          // No hubo formulario web: la columna es obligatoria y la versión deja claro que no es una aceptación de la web
          privacyAcceptedAt: c.capturedAt,
          privacyVersion: "sin-formulario-web",
          marketingConsent: false,
          idempotencyKey: key,
          payloadHash: crypto.createHash("sha256").update(key).digest("hex"),
          ipHash: null,
          attendedAt: null,
          attendedBy: null,
          createdAt: c.capturedAt,
        });
        break;
      } catch (e) {
        if (!(e instanceof DuplicateKeyError)) throw e;
        const same = await this.byKey(key);
        if (same) return { outcome: "replayed" as const, request: same };
        if (attempt >= 3) throw e;
      }
    }
    await this.d.crm.log("lead", lead.id, "note", `Captado por ${origin} (${request.reference})`, CAPTURE_AUTHOR).catch(() => undefined);
    const notify = this.d.onCreated;
    if (notify && (this.d.now ?? Date.now)() - c.capturedAt <= NOTIFY_WINDOW_MS) setImmediate(() => void Promise.resolve().then(() => notify(request)).catch(() => undefined));
    return { outcome: "created" as const, request };
  }

  private async leadFor(c: CapturedLead, origin: string, retry = true): Promise<Lead> {
    const email = c.email?.trim().toLowerCase() || null;
    const leads = await this.d.store.list("leads", {}, { desc: true, limit: SCAN_LIMIT });
    const real = email && !isPlaceholderEmail(email) ? email : null;
    const same = leads.filter((l) => (email && l.email?.toLowerCase() === email) || samePhone(l.phone, c.phone));
    const open = same.find((l) => l.status !== "converted" && l.status !== "disqualified");
    if (open) {
      if (open.archivedAt) await this.d.crm.restoreLead(open.id, CAPTURE_AUTHOR, "Lead recuperado automáticamente por una nueva solicitud");
      const fill: Partial<Lead> = {};
      if (!open.phone && c.phone) fill.phone = c.phone;
      if (!open.email && real) fill.email = real;
      if (!Object.keys(fill).length) return open;
      return this.d.store.update("leads", open.id, { ...fill, updatedAt: (this.d.now ?? Date.now)() });
    }
    const converted = same.find((l) => l.status === "converted" && l.convertedCompanyId);
    try {
      return await this.d.crm.createLead({ name: c.name, email, phone: c.phone, source: origin, priority: "normal", companyId: converted?.convertedCompanyId ?? null }, CAPTURE_AUTHOR);
    } catch (e) {
      if (retry && e instanceof CrmError && e.code === "conflict") return this.leadFor(c, origin, false);
      throw e;
    }
  }
}
