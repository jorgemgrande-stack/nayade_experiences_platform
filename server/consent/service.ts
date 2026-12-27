/**
 * CAP-07 · Servicio del registro de consentimientos. Todo llega por puertos (almacén, reloj, secretos, correo): en las
 * pruebas son dobles en memoria; no contacta a nadie ni activa medición.
 */
import {
  cleanConsentText, consentAllowsDestination, ConsentInputError, normalizeEmail, retainUntil, sha256, subjectHash, validatePolicyInput, verifyWithdrawToken, withdrawToken,
  CONSENT_PURPOSES, type ConsentDestination, type ConsentPolicy, type ConsentPurpose, type ConsentRecord, type WithdrawChannel,
} from "./core";
import type { ConsentStore } from "./store";

/** Aviso de baja al interesado (opcional). Sin puerto, no se envía nada. */
export interface WithdrawMailPort {
  send(m: { to: string; purposeLabel: string; at: number }): Promise<void>;
}

export interface ConsentDeps {
  store: ConsentStore;
  tenantId: string;
  now: () => number;
  secrets: () => readonly string[];
  baseUrl: () => string;
  mail?: WithdrawMailPort;
}

/** Una casilla que se mostró en el formulario publicado (lo decide el servidor, nunca el navegador). */
export interface ShownCheckbox {
  purpose: ConsentPurpose;
  text: string;
  given: boolean;
}
export interface SubmissionConsents {
  email: string;
  leadId: number | null;
  locale: string;
  /** `form:<página>:<bloque>` */
  source: string;
  ipHash: string | null;
  boxes: ShownCheckbox[];
}

/** Estado visible de una finalidad. «not_ticked» (casilla sin marcar) NO es «refused» (oposición expresa). */
export type PurposeStatus = "given" | "withdrawn" | "refused" | "not_ticked" | "none";
export function purposeStatus(records: readonly ConsentRecord[], purpose: ConsentPurpose): PurposeStatus {
  const mine = records.filter((r) => r.purpose === purpose).sort((a, b) => b.id - a.id);
  if (mine.some((r) => r.given && r.withdrawnAt === null)) return "given";
  if (!mine.length) return "none";
  if (mine[0].withdrawnAt !== null) return mine[0].given ? "withdrawn" : "refused";
  return "not_ticked";
}

export class ConsentRegistry {
  constructor(private d: ConsentDeps) {}

  /** Un registro por casilla MOSTRADA (dada o no), con la versión vigente del texto. Una casilla no mostrada no genera nada. */
  async recordSubmission(c: SubmissionConsents): Promise<ConsentRecord[]> {
    const email = normalizeEmail(c.email);
    if (!email) return [];
    const now = this.d.now();
    const policy = await this.d.store.getPolicy(this.d.tenantId);
    const out: ConsentRecord[] = [];
    for (const b of c.boxes) {
      if (!(CONSENT_PURPOSES as readonly string[]).includes(b.purpose)) continue;
      const text = cleanConsentText(b.text);
      if (!text) continue;
      const locale = (c.locale || "es").slice(0, 8);
      const t = await this.d.store.ensureText({ tenantId: this.d.tenantId, purpose: b.purpose, locale, text, hash: sha256(text), now, by: "formulario" });
      out.push(
        await this.d.store.insertRecord(
          { tenantId: this.d.tenantId, subjectHash: subjectHash(this.d.tenantId, email), email, leadId: c.leadId, purpose: b.purpose, textId: t.id, textVersion: t.version, given: b.given, givenAt: b.given ? now : null, source: c.source.slice(0, 160), locale, ipHash: c.ipHash, createdAt: now, retainUntil: retainUntil(policy, now) },
          { action: b.given ? "given" : "not_given", channel: "form", actor: "persona" },
        ),
      );
    }
    return out;
  }

  /** Enlace de baja por correo para un registro (no caduca). */
  withdrawUrl(recordId: number): string {
    const secret = this.d.secrets()[0];
    if (!secret) throw new Error("Sin secreto de enlaces");
    return `${this.d.baseUrl().replace(/\/+$/, "")}/consentimiento/baja/${withdrawToken(recordId, this.d.tenantId, secret)}`;
  }

  /** Enlace válido → registro (de esta empresa) o null. */
  async recordForToken(token: unknown): Promise<ConsentRecord | null> {
    const id = verifyWithdrawToken(token, this.d.tenantId, this.d.secrets());
    return id ? this.d.store.getRecord(this.d.tenantId, id) : null;
  }

  /** Baja desde el enlace del correo: retira esa finalidad para ese correo. Idempotente. */
  async withdrawByToken(token: unknown): Promise<{ ok: boolean; changed: number }> {
    const r = await this.recordForToken(token);
    if (!r) return { ok: false, changed: 0 };
    const out = await this.withdrawNow(r.email, r.purpose, "email_link", "persona:enlace", r.leadId);
    return { ok: true, changed: out.changed };
  }

  /**
   * Baja u oposición registrada por una persona del equipo desde la ficha. Si la persona nunca aceptó (casilla sin marcar o sin
   * casilla), queda una OPOSICIÓN EXPRESA: no es lo mismo que la ausencia de aceptación.
   */
  async withdrawFromFicha(leadId: number, purpose: ConsentPurpose, actor: string, leadEmail?: string | null): Promise<{ changed: number; explicitRefusal: boolean }> {
    const mine = await this.d.store.listByLead(this.d.tenantId, leadId);
    const email = mine.find((r) => r.purpose === purpose)?.email ?? mine[0]?.email ?? normalizeEmail(leadEmail);
    if (!email) throw new ConsentInputError("La solicitud no tiene un correo válido");
    const r = await this.withdrawNow(email, purpose, "ficha", `equipo:${actor}`.slice(0, 120), leadId);
    return { changed: r.changed, explicitRefusal: r.explicit };
  }

  private async withdrawNow(email: string, purpose: ConsentPurpose, channel: WithdrawChannel, actor: string, leadId: number | null): Promise<{ changed: number; explicit: boolean }> {
    const at = this.d.now();
    let changed = await this.d.store.withdraw({ tenantId: this.d.tenantId, email, purpose, at, channel, actor });
    let explicit = false;
    if (changed === 0) {
      // Nada vigente que retirar. Si ya consta una retirada/oposición, no se repite; si no, se registra la oposición expresa
      // (distinta de «casilla sin marcar», que es solo ausencia de aceptación).
      const all = await this.d.store.listByEmail(this.d.tenantId, email);
      const mine = all.filter((x) => x.purpose === purpose).sort((a, b) => b.id - a.id);
      if (mine.length === 0 || mine[0].withdrawnAt === null) {
        const text = mine[0] ? { id: mine[0].textId, version: mine[0].textVersion } : await this.d.store.ensureText({ tenantId: this.d.tenantId, purpose, locale: "es", text: "(sin casilla) oposición expresa registrada", hash: sha256("(sin casilla) oposición expresa registrada"), now: at, by: "sistema" });
        const policy = await this.d.store.getPolicy(this.d.tenantId);
        await this.d.store.insertRecord(
          { tenantId: this.d.tenantId, subjectHash: subjectHash(this.d.tenantId, email), email, leadId, purpose, textId: text.id, textVersion: "version" in text ? text.version : 0, given: false, givenAt: null, source: `oposicion:${channel}`, locale: mine[0]?.locale ?? "es", ipHash: null, createdAt: at, retainUntil: retainUntil(policy, at) },
          { action: "withdrawn", channel, actor },
          { channel, actor },
        );
        changed = 1;
        explicit = true;
      }
    }
    if (changed > 0 && this.d.mail) await this.d.mail.send({ to: email, purposeLabel: purpose, at }).catch(() => {});
    return { changed, explicit };
  }

  /** Ficha: registros de la solicitud y de su correo (otras solicitudes del mismo correo), con historial y enlace de baja. */
  async viewForLead(leadId: number, email: string | null) {
    const byLead = await this.d.store.listByLead(this.d.tenantId, leadId);
    const mail = normalizeEmail(email);
    const byMail = mail ? await this.d.store.listByEmail(this.d.tenantId, mail) : [];
    const all = Array.from(new Map([...byLead, ...byMail].map((r) => [r.id, r])).values()).sort((a, b) => b.id - a.id);
    const events = await this.d.store.events(this.d.tenantId, all.map((r) => r.id));
    const status = Object.fromEntries(CONSENT_PURPOSES.map((p) => [p, purposeStatus(all, p)])) as Record<ConsentPurpose, PurposeStatus>;
    return { records: all, events, status, current: Object.fromEntries(CONSENT_PURPOSES.map((p) => [p, all.some((r) => r.purpose === p && r.given && r.withdrawnAt === null)])) as Record<ConsentPurpose, boolean> };
  }

  /** Lectura para destinos (newsletter, medición): consentimiento vigente Y destino abierto. Cerrado de serie. */
  async allows(email: string, destination: ConsentDestination): Promise<boolean> {
    const mail = normalizeEmail(email);
    if (!mail) return false;
    return consentAllowsDestination(await this.d.store.listByEmail(this.d.tenantId, mail), destination, await this.d.store.getPolicy(this.d.tenantId));
  }

  getPolicy() {
    return this.d.store.getPolicy(this.d.tenantId);
  }
  async setPolicy(raw: unknown): Promise<ConsentPolicy> {
    const p = validatePolicyInput(raw);
    await this.d.store.setPolicy(this.d.tenantId, p);
    return p;
  }
}
