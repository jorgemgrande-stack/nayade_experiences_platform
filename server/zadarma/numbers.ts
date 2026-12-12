/**
 * Cuenta del proveedor, catálogo, pedidos y asignaciones de «Mis números». Es la ÚNICA gestión de numeración por empresa.
 *
 * Reglas que protegen al cliente:
 *  - Un pedido se registra ANTES de llamar a Zadarma (clave por número y periodo) y no se envía otro igual mientras el
 *    anterior esté en curso o incierto.
 *  - Tras un timeout NO se repite la compra: se consulta la lista de números de la cuenta y se adopta lo que conste.
 *  - Quitar una asignación a un módulo nunca libera el número ni toca las demás asignaciones.
 *  - Las compras reales están cerradas (realActionsOpen) mientras no haya orden expresa; el modo simulado nunca cobra.
 */
import {
  canConnectWhatsapp, eligibleFor, orderKey, reusableNumbers,
  type AccountState, type NumberCapabilities, type NumberStatus, type ZadarmaHolder, type ZadarmaModule, type ZadarmaNumber,
} from "../../shared/zadarma";
import { ZadarmaError, type Destination, type ProviderNumber, type RegistrationResult } from "./client";
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";
import type { NumberInput, OrderRow } from "./store";

/** Estado literal de Zadarma → estado de Elephant Connect. */
export function mapNumberStatus(s: string): { status: NumberStatus; docs: ZadarmaNumber["documents"]["state"] } {
  switch (s) {
    case "on": return { status: "active", docs: "approved" };
    case "parking": return { status: "suspended", docs: "approved" };
    case "checking": return { status: "pending_activation", docs: "submitted" };
    case "checking_upload": return { status: "docs_pending", docs: "missing" };
    case "reserved_on": return { status: "reserved", docs: "not_required" };
    case "reserved_checking": return { status: "reserved", docs: "submitted" };
    case "reserved_checking_upload": return { status: "docs_pending", docs: "missing" };
    default: return { status: "requested", docs: "not_required" };
  }
}

/** Qué admite un número según lo que declara el proveedor (nunca se supone). `smsOut` lo fija la lista de remitentes. */
export function capabilitiesOf(p: ProviderNumber, smsOut: boolean): NumberCapabilities {
  const active = p.status === "on";
  return { voiceIn: active, voiceOut: active, smsOut: active && smsOut, smsIn: active && p.receiveSms };
}

const toInput = (p: ProviderNumber, caps: NumberCapabilities, prev: ZadarmaNumber | null): NumberInput => {
  const m = mapNumberStatus(p.status);
  return {
    e164: p.e164, country: prev?.country ?? "ES", destination: p.description ?? prev?.destination ?? null, status: m.status, providerStatus: p.status, capabilities: caps,
    setupFee: prev?.setupFee ?? null, monthlyFee: p.monthlyFee ?? prev?.monthlyFee ?? null, currency: p.currency ?? prev?.currency ?? "EUR",
    paidUntil: p.stopDate ? new Date(p.stopDate.replace(" ", "T") + "Z").toISOString() : null, autoRenew: p.autorenew,
    documents: { required: m.docs !== "not_required" || !!prev?.documents.required, state: m.docs, note: prev?.documents.note ?? null },
  };
};

const validHolder = (h: ZadarmaHolder): string | null => {
  if (!h.name.trim() || !h.taxId.trim() || !h.address.trim() || !h.city.trim() || !h.postalCode.trim()) return "Faltan datos del titular (nombre, identificación fiscal y dirección completa).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(h.email)) return "El correo del titular no es válido.";
  if (!/^[A-Za-z]{2}$/.test(h.country)) return "El país debe ser un código de dos letras.";
  return null;
};

export class NumbersService {
  constructor(private readonly d: ZadarmaDeps) {}

  // ── Cuenta ───────────────────────────────────────────────────────────────────────

  async account() {
    const a = await this.d.store.account();
    return { ...a, mode: this.d.mode(), realActionsOpen: this.d.mode() === "simulated" ? true : this.d.realActionsOpen() };
  }

  /**
   * Alta de la cuenta de telefonía de la empresa a través del distribuidor. Recorre las tres respuestas documentadas:
   * id inmediato, código al correo (se introduce aquí) o enlace al correo (se refleja tal cual y se comprueba después).
   */
  async registerAccount(holder: ZadarmaHolder): Promise<{ state: AccountState; confirmation: "code" | "link" | "unknown" }> {
    const bad = validHolder(holder);
    if (bad) throw new ZadarmaServiceError("invalid_input", bad);
    const cur = await this.d.store.account();
    if (cur.state === "active" || cur.state === "pending_code" || cur.state === "pending_link") throw new ZadarmaServiceError("conflict", "La empresa ya tiene una cuenta de telefonía en curso.");
    const partner = await this.d.partnerApi();
    if (!partner) throw new ZadarmaServiceError("precondition", "El acceso de distribuidor de Zadarma aún no está activo (solicitud #907940). Mientras tanto solo funciona el recorrido de prueba.");
    let r: RegistrationResult;
    try {
      // Si una petición anterior se perdió por timeout, la cuenta puede existir ya: se consulta antes de registrar otra vez.
      const existing = await partner.findUser({ email: holder.email });
      if (existing) r = { kind: "created", userId: existing.id };
      else r = await partner.registerUser({ email: holder.email, firstName: holder.name, organization: holder.kind === "company" ? holder.name : undefined, country: holder.country.toUpperCase(), city: holder.city, address: holder.address, phone: holder.phone ?? undefined, language: "es", currency: "EUR" });
    } catch (e) {
      throw this.fail(e);
    }
    if (r.kind === "created") {
      await this.d.store.saveAccount({ holder, state: "pending_code", confirmation: "unknown", providerUserId: r.userId, mode: this.d.mode() });
      await this.finishAccount(r.userId);
      return { state: "active", confirmation: "unknown" };
    }
    await this.d.store.saveAccount({ holder, state: r.kind === "code" ? "pending_code" : "pending_link", confirmation: r.kind, providerUserId: null, mode: this.d.mode() });
    return { state: r.kind === "code" ? "pending_code" : "pending_link", confirmation: r.kind };
  }

  /** Confirma el correo con el código que Zadarma envió a la persona titular. */
  async confirmAccount(code: string) {
    const a = await this.d.store.account();
    if (a.state !== "pending_code" || !a.holder) throw new ZadarmaServiceError("precondition", "No hay ninguna confirmación por código pendiente.");
    const partner = await this.d.partnerApi();
    if (!partner) throw new ZadarmaServiceError("precondition", "El acceso de distribuidor de Zadarma aún no está activo.");
    try {
      const r = await partner.confirmRegistration(a.holder.email, code.trim());
      await this.finishAccount(r.userId);
    } catch (e) {
      throw this.fail(e);
    }
    return { state: "active" as AccountState };
  }

  /** Cuando Zadarma exige abrir un enlace del correo: comprueba si ya se abrió. */
  async refreshAccount() {
    const a = await this.d.store.account();
    if (a.state === "active" || !a.holder || a.state === "none") return { state: a.state };
    const partner = await this.d.partnerApi();
    if (!partner) return { state: a.state };
    try {
      const u = await partner.findUser({ email: a.holder.email });
      if (u?.active) await this.finishAccount(u.id);
    } catch (e) {
      throw this.fail(e);
    }
    return { state: (await this.d.store.account()).state };
  }

  private async finishAccount(userId: string) {
    const partner = (await this.d.partnerApi())!;
    const keys = await partner.userApiKeys(userId);
    if (!keys) throw new ZadarmaServiceError("unavailable", "Zadarma ha activado la cuenta pero no entrega las claves de acceso todavía. Vuelve a comprobar en unos minutos.");
    await this.d.saveCredentials(keys, "system:zadarma");
    await this.d.store.saveAccount({ state: "active", providerUserId: userId, mode: this.d.mode() });
    await this.refreshBalance().catch(() => undefined);
  }

  async refreshBalance() {
    const b = await (await this.d.api()).balance();
    await this.d.store.saveAccount({ balance: b.balance, currency: b.currency });
    return b;
  }

  // ── Catálogo ─────────────────────────────────────────────────────────────────────

  async destinations(country: string): Promise<Destination[]> {
    if (!/^[A-Za-z]{2}$/.test(country)) throw new ZadarmaServiceError("invalid_input", "País no válido.");
    return this.guardApi((api) => api.destinations(country.toUpperCase()));
  }
  async availableNumbers(directionId: string, mask?: string) {
    if (!/^[\w-]{1,40}$/.test(directionId)) throw new ZadarmaServiceError("invalid_input", "Destino no válido.");
    return this.guardApi((api) => api.availableNumbers(directionId, mask?.replace(/\D/g, "") || undefined));
  }

  // ── Numeración de la empresa ─────────────────────────────────────────────────────

  numbers() { return this.d.store.numbers(); }

  /** Lo que ve cada módulo antes de ofrecer contratar otro número. */
  async suggestionsFor(module: ZadarmaModule) {
    const nums = await this.d.store.numbers();
    return { ...reusableNumbers(module, nums), all: nums.length };
  }

  /** Sincroniza con la cuenta del proveedor: estados, documentos, renovación y capacidades reales por número. */
  async syncNumbers(): Promise<{ updated: number }> {
    const api = await this.d.api().catch((e) => { throw this.fail(e); });
    let provider: ProviderNumber[];
    try { provider = await api.listNumbers(); } catch (e) { throw this.fail(e); }
    let updated = 0;
    for (const p of provider) {
      const prev = await this.d.store.numberByE164(p.e164);
      let smsOut = false;
      if (p.status === "on") smsOut = (await api.smsSenders(p.e164).catch(() => [])).some((s) => s.replace(/\D/g, "") === p.e164.replace(/\D/g, ""));
      const id = await this.d.store.upsertNumber(toInput(p, capabilitiesOf(p, smsOut), prev));
      updated++;
      for (const o of await this.d.store.orders()) if (o.e164 === p.e164 && o.numberId == null) await this.d.store.updateOrder(o.id, { numberId: id, state: p.status === "on" ? "active" : "submitted" });
    }
    return { updated };
  }

  /**
   * Pide un número. Seguro frente a repeticiones y a respuestas inciertas (ver reglas arriba). Con `module`, deja el número
   * asignado a ese módulo (p. ej. WhatsApp) en cuanto exista, aunque siga reservado o pendiente de documentos.
   */
  async orderNumber(i: { directionId: string; numberId: string; e164: string; period?: "month" | "3month"; receiveSms?: boolean; documentsGroupId?: string; module?: ZadarmaModule; actor: number | null }) {
    if (!/^\+\d{6,15}$/.test(i.e164)) throw new ZadarmaServiceError("invalid_input", "Número no válido.");
    const acc = await this.d.store.account();
    if (acc.state !== "active") throw new ZadarmaServiceError("precondition", "Antes hay que activar la cuenta de telefonía de la empresa.");
    if (this.d.mode() === "live" && !this.d.realActionsOpen()) throw new ZadarmaServiceError("forbidden", "La contratación real de números está cerrada en esta fase.");
    const existing = await this.d.store.numberByE164(i.e164);
    if (existing && existing.status !== "released" && existing.status !== "failed") {
      if (i.module) await this.d.store.assign(existing.id, i.module, null, i.actor);
      return { order: null, number: existing, outcome: "already_yours" as const };
    }
    const dest = (await this.guardApi((api) => api.destinations(acc.holder?.country ?? "ES", i.directionId)))[0] as Destination | undefined;
    const { order, created } = await this.d.store.beginOrder({
      key: orderKey(i.e164, i.period === "3month" ? "yearly" : "monthly"), e164: i.e164, period: i.period === "3month" ? "yearly" : "monthly",
      priceSetup: dest?.setupFee ?? null, pricePeriod: dest?.monthlyFee ?? null, requestedBy: i.actor,
    });
    if (!created) {
      // Pedido ya enviado o dudoso: se comprueba, nunca se repite la compra.
      return { order: await this.reconcileOrder(order.id), number: await this.d.store.numberByE164(i.e164), outcome: "in_progress" as const };
    }
    const api = await this.d.api();
    try {
      const r = await api.orderNumber({ numberId: i.numberId, directionId: i.directionId, documentsGroupId: i.documentsGroupId, receiveSms: i.receiveSms, period: i.period });
      await this.d.store.updateOrder(order.id, { state: r.activated ? "active" : "submitted" });
    } catch (e) {
      if (e instanceof ZadarmaError && e.uncertain) {
        await this.d.store.updateOrder(order.id, { state: "uncertain", error: "Zadarma no respondió: se comprueba su estado antes de repetir." });
        const o = await this.reconcileOrder(order.id);
        const num = await this.d.store.numberByE164(i.e164);
        if (num && i.module) await this.d.store.assign(num.id, i.module, null, i.actor);
        return { order: o, number: num, outcome: o?.state === "failed" ? ("not_found" as const) : ("uncertain" as const) };
      }
      await this.d.store.updateOrder(order.id, { state: "failed", error: e instanceof ZadarmaError ? e.providerMessage ?? e.message : "Error" });
      throw this.fail(e);
    }
    await this.syncNumbers();
    const num = await this.d.store.numberByE164(i.e164);
    if (num && i.module) await this.d.store.assign(num.id, i.module, null, i.actor);
    return { order: await this.d.store.order(order.id), number: num, outcome: "ordered" as const };
  }

  /** Consulta la cuenta del proveedor para saber si un pedido dudoso llegó a ejecutarse. */
  async reconcileOrder(orderId: number): Promise<OrderRow | null> {
    const o = await this.d.store.order(orderId);
    if (!o || !["uncertain", "submitting", "submitted"].includes(o.state)) return o;
    let list: ProviderNumber[];
    try { list = await (await this.d.api()).listNumbers(); } catch { return o; }
    const found = list.find((p) => p.e164 === o.e164);
    if (found) {
      await this.syncNumbers();
      return this.d.store.order(orderId);
    }
    if (o.state === "uncertain") await this.d.store.updateOrder(orderId, { state: "failed", error: "Zadarma no tiene este número en la cuenta: no se ha cobrado. Puedes volver a pedirlo." });
    return this.d.store.order(orderId);
  }

  async setAutorenew(numberId: number, on: boolean) {
    const n = await this.mustNumber(numberId);
    await this.guardApi((api) => api.setAutorenew(n.e164, on));
    await this.syncNumbers();
  }

  // ── Asignaciones ─────────────────────────────────────────────────────────────────

  /** Asigna el número a un módulo. Los números aún no activos pueden asignarse (intención) pero no cuentan como «listos». */
  async assign(numberId: number, module: ZadarmaModule, target: string | null, actor: number | null) {
    const n = await this.mustNumber(numberId);
    if (n.status === "released" || n.status === "failed" || n.status === "suspended") throw new ZadarmaServiceError("precondition", "Este número no está disponible para asignar.");
    const e = eligibleFor(module, n);
    if (!e.ok && n.status === "active") throw new ZadarmaServiceError("precondition", e.reason);
    await this.d.store.assign(numberId, module, target?.trim().slice(0, 160) || null, actor);
    return this.mustNumber(numberId);
  }

  async unassign(numberId: number, module: ZadarmaModule) {
    await this.mustNumber(numberId);
    await this.d.store.unassign(numberId, module);
    return this.mustNumber(numberId);
  }

  /** Estado del paso «número» de WhatsApp AI: elegir el suyo o contratar uno, y si ya puede abrirse «Conectar WhatsApp». */
  async whatsappStep() {
    const nums = await this.d.store.numbers();
    const mine = nums.find((n) => n.assignments.some((a) => a.module === "whatsapp")) ?? null;
    const sug = reusableNumbers("whatsapp", nums.filter((n) => n.id !== mine?.id));
    const account = await this.d.store.account();
    return {
      mode: this.d.mode(),
      accountState: account.state,
      selected: mine,
      canConnect: mine ? canConnectWhatsapp(mine) : false,
      waiting: mine && !canConnectWhatsapp(mine) ? { reason: eligibleFor("whatsapp", mine) } : null,
      reuse: sug,
    };
  }

  // ── Utilidades ───────────────────────────────────────────────────────────────────

  private async mustNumber(id: number) {
    const n = await this.d.store.number(id);
    if (!n) throw new ZadarmaServiceError("not_found", "Número no encontrado.");
    return n;
  }
  private async guardApi<T>(fn: (api: Awaited<ReturnType<ZadarmaDeps["api"]>>) => Promise<T>): Promise<T> {
    try { return await fn(await this.d.api()); } catch (e) { throw this.fail(e); }
  }
  /** Traduce errores del proveedor a mensajes para la persona. */
  fail(e: unknown): Error {
    if (e instanceof ZadarmaServiceError) return e;
    if (e instanceof ZadarmaError) {
      const m: Record<string, [ZadarmaServiceError["code"], string]> = {
        auth: ["precondition", "Zadarma ha rechazado las claves de la cuenta de la empresa."],
        rate_limit: ["unavailable", "Zadarma limita las peticiones. Inténtalo de nuevo en un minuto."],
        timeout: ["unavailable", "Zadarma no respondió a tiempo."],
        unavailable: ["unavailable", "Zadarma no está disponible ahora. Inténtalo de nuevo en unos minutos."],
        not_distributor: ["precondition", "El acceso de distribuidor de Zadarma aún no está activo (solicitud #907940)."],
        no_credentials: ["precondition", "La empresa aún no tiene cuenta de telefonía activa."],
        bad_request: ["invalid_input", e.providerMessage ? `Zadarma indica: ${e.providerMessage}` : "Zadarma ha rechazado la petición."],
      };
      const [code, msg] = m[e.kind] ?? ["unavailable", e.message];
      return new ZadarmaServiceError(code, msg);
    }
    return e instanceof Error ? e : new Error("Error");
  }
}
