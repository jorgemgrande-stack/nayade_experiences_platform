/**
 * Elephant SMS: remitentes, envío, plantillas, historial y bandeja de entrada.
 *
 * Estados (solo los que la documentación de Zadarma respalda):
 *  - queued: guardado en Elephant Connect, la petición aún no tiene respuesta clara;
 *  - sent: Zadarma ACEPTÓ la petición. Zadarma no documenta recibos de entrega ni estados posteriores: «aceptado» NO es
 *    «entregado» y el panel no lo presenta como tal;
 *  - failed: Zadarma denegó ese destino en la propia petición (`denied_numbers`) o rechazó el envío;
 *  - received: SMS entrante (solo en números que admiten recepción).
 * Tras un timeout NO se reenvía: el mensaje queda «sin confirmar» para que lo revise una persona.
 */
import { MODULE_LIMITS, type ZadarmaNumber } from "../../shared/zadarma";
import { ZadarmaError } from "./client";
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";
import { eventHash, type SmsRow } from "./store";

const digits = (v: string) => v.replace(/\D/g, "");
const normalize = (v: string) => `+${digits(v)}`;

export interface SenderOption {
  value: string;
  label: string;
  kind: "number" | "text";
  /** El número admite además recibir SMS. */
  inbox: boolean;
}

export class SmsService {
  constructor(private readonly d: ZadarmaDeps) {}

  private async smsNumbers(): Promise<ZadarmaNumber[]> {
    return (await this.d.store.numbers()).filter((n) => n.status === "active" && n.capabilities.smsOut);
  }

  async senders(): Promise<SenderOption[]> {
    return (await this.smsNumbers()).map((n) => ({ value: n.e164, label: n.e164, kind: "number" as const, inbox: n.capabilities.smsIn }));
  }

  /** La bandeja solo existe si algún número de la empresa admite recepción. */
  async inboxAvailable(): Promise<{ available: boolean; numbers: string[]; reason: string | null }> {
    const nums = (await this.d.store.numbers()).filter((n) => n.status === "active" && n.capabilities.smsIn);
    if (nums.length) return { available: true, numbers: nums.map((n) => n.e164), reason: null };
    return { available: false, numbers: [], reason: "Ninguno de tus números admite recibir SMS (Zadarma solo lo permite en números móviles de algunos países y con requisitos de antigüedad y verificación)." };
  }

  async send(i: { sender: string; recipients: string[]; text: string; actor: number | null }) {
    const text = i.text.trim();
    if (!text) throw new ZadarmaServiceError("invalid_input", "Escribe el mensaje.");
    if (text.length > MODULE_LIMITS.smsMax) throw new ZadarmaServiceError("invalid_input", `El mensaje no puede superar ${MODULE_LIMITS.smsMax} caracteres.`);
    const list = Array.from(new Set(i.recipients.map((r) => r.trim()).filter(Boolean).map(normalize)));
    if (!list.length) throw new ZadarmaServiceError("invalid_input", "Indica al menos un destinatario.");
    if (list.length > MODULE_LIMITS.smsRecipientsMax) throw new ZadarmaServiceError("invalid_input", `Como máximo ${MODULE_LIMITS.smsRecipientsMax} destinatarios por envío.`);
    const bad = list.find((r) => !/^\+\d{8,15}$/.test(r));
    if (bad) throw new ZadarmaServiceError("invalid_input", `El número ${bad} no es válido (formato internacional, p. ej. +34600111222).`);
    const sender = normalize(i.sender);
    if (!(await this.smsNumbers()).some((n) => n.e164 === sender)) throw new ZadarmaServiceError("precondition", "Ese remitente no es un número de tu empresa con envío de SMS.");
    if (this.d.mode() === "live" && !this.d.realActionsOpen()) throw new ZadarmaServiceError("forbidden", "El envío real de SMS está cerrado en esta fase.");

    const rows: SmsRow[] = [];
    for (const r of list) {
      const row = await this.d.store.addSms({ direction: "out", sender, recipient: r, body: text, status: "queued", providerRef: null, error: null, sentBy: i.actor });
      if (row) rows.push(row);
    }
    try {
      const res = await (await this.d.api()).sendSms(list, text, digits(sender));
      const denied = new Map(res.denied.map((x) => [digits(x.number), x.reason]));
      for (const row of rows) {
        const reason = denied.get(digits(row.recipient));
        await this.d.store.updateSmsStatus(row.id, reason ? "failed" : "sent", reason ?? null);
      }
    } catch (e) {
      if (e instanceof ZadarmaError && e.uncertain) {
        for (const row of rows) await this.d.store.updateSmsStatus(row.id, "queued", "Sin confirmación de Zadarma: no se reenvía automáticamente. Revisa antes de volver a enviar.");
      } else {
        for (const row of rows) await this.d.store.updateSmsStatus(row.id, "failed", e instanceof ZadarmaError ? e.providerMessage ?? e.message : "Error");
      }
      if (!(e instanceof ZadarmaError)) throw e;
    }
    return this.d.store.smsList({ limit: Math.max(rows.length, 1) });
  }

  history(f: { limit?: number; direction?: "in" | "out" }) { return this.d.store.smsList({ limit: Math.min(Math.max(f.limit ?? 50, 1), 200), direction: f.direction }); }

  templates() { return this.d.store.templates(); }
  async saveTemplate(name: string, body: string) {
    const n = name.trim();
    if (!n || n.length > MODULE_LIMITS.templateMax) throw new ZadarmaServiceError("invalid_input", `El nombre debe tener entre 1 y ${MODULE_LIMITS.templateMax} caracteres.`);
    if (!body.trim() || body.length > MODULE_LIMITS.smsMax) throw new ZadarmaServiceError("invalid_input", "Texto de plantilla no válido.");
    await this.d.store.saveTemplate(n, body.trim());
  }
  deleteTemplate(id: number) { return this.d.store.deleteTemplate(id); }

  /** SMS entrante (aviso `SMS`, ya verificado). Solo si el número receptor es de la empresa y admite recepción. */
  async handleInbound(body: Record<string, unknown>): Promise<"applied" | "duplicate" | "foreign" | "ignored"> {
    const r = (typeof body.result === "string" ? safeJson(body.result) : body.result) as Record<string, unknown> | null;
    const from = r?.caller_id == null ? "" : String(r.caller_id);
    const to = r?.caller_did == null ? "" : String(r.caller_did);
    const text = r?.text == null ? "" : String(r.text);
    if (!from || !to || !text) return "ignored";
    const mine = (await this.d.store.numbers()).find((n) => digits(n.e164) === digits(to) && n.capabilities.smsIn);
    if (!mine) return "foreign";
    // Zadarma no envía un identificador del SMS: la huella es remitente + receptor + texto + minuto.
    const ref = eventHash(["sms", from, to, text, this.d.now().toISOString().slice(0, 16)]);
    const row = await this.d.store.addSms({ direction: "in", sender: normalize(from), recipient: mine.e164, body: text.slice(0, MODULE_LIMITS.smsMax), status: "received", providerRef: ref, error: null, sentBy: null });
    return row ? "applied" : "duplicate";
  }
}

function safeJson(s: string): Record<string, unknown> | null {
  try { return JSON.parse(s); } catch { return null; }
}
