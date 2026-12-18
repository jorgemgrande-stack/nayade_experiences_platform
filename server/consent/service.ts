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
    const changed = await this.withdrawNow(r.email, r.purpose, "email_link", "persona:enlace");
    return { ok: true, changed };
  }

  /** Baja registrada por una persona del equipo desde la ficha. */
  async withdrawFromFicha(leadId: number, purpose: ConsentPurpose, actor: string): Promise<{ changed: number }> {
    const mine = await this.d.store.listByLead(this.d.tenantId, leadId);
    const rec = mine.find((r) => r.purpose === purpose);
    if (!rec) throw new ConsentInputError("Esa solicitud no tiene registro de esa finalidad");
    return { changed: await this.withdrawNow(rec.email, purpose, "ficha", `equipo:${actor}`.slice(0, 120)) };
  }

  private async withdrawNow(email: string, purpose: ConsentPurpose, channel: WithdrawChannel, actor: string): Promise<number> {
    const at = this.d.now();
    const changed = await this.d.store.withdraw({ tenantId: this.d.tenantId, email, purpose, at, channel, actor });
    if (changed > 0 && this.d.mail) await this.d.mail.send({ to: email, purposeLabel: purpose, at }).catch(() => {});
    return changed;
  }

  /** Ficha: registros de la solicitud y de su correo (otras solicitudes del mismo correo), con historial y enlace de baja. */
  async viewForLead(leadId: number, email: string | null) {
    const byLead = await this.d.store.listByLead(this.d.tenantId, leadId);
    const mail = normalizeEmail(email);
    const byMail = mail ? await this.d.store.listByEmail(this.d.tenantId, mail) : [];
    const all = Array.from(new Map([...byLead, ...byMail].map((r) => [r.id, r])).values()).sort((a, b) => b.id - a.id);
    const events = await this.d.store.events(this.d.tenantId, all.map((r) => r.id));
    return { records: all, events, current: Object.fromEntries(CONSENT_PURPOSES.map((p) => [p, all.some((r) => r.purpose === p && r.given && r.withdrawnAt === null)])) as Record<ConsentPurpose, boolean> };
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
