/**
 * Cuenta del proveedor, catálogo, pedidos y asignaciones de «Mis números». Es la ÚNICA gestión de numeración por empresa.
 *
 * Reglas que protegen al cliente:
 *  - Un pedido se registra ANTES de llamar a Zadarma (clave por número y periodo) y no se envía otro igual mientras el
 *    anterior esté en curso o incierto.
 *  - Tras un timeout NO se repite la compra: se consulta la lista de números de la cuenta y se adopta lo que conste.
 *  - Quitar una asignación a un módulo nunca libera el número ni toca las demás asignaciones.
 *  - Las compras reales están cerradas mientras la barrera global y la autorización de la empresa no estén abiertas; el modo simulado nunca cobra.
 *  - Una cuenta de Zadarma se vincula a UNA empresa: antes de guardar sus claves se reservan en el índice global el correo del titular y
 *    el usuario del proveedor. Encontrar un usuario por correo solo sirve si ese correo lo reservó antes esta misma empresa.
 */
import {
  MODULE_LABELS, ZADARMA_PROVIDER, canConnectWhatsapp, eligibleFor, orderKey, reusableNumbers,
  type AccountState, type DocGroup, type NumberCapabilities, type NumberStatus, type ZadarmaHolder, type ZadarmaModule, type ZadarmaNumber,
} from "../../shared/zadarma";
import { createHash } from "node:crypto";
import { ProviderIndexUnavailable, emailRef, type RefKind } from "./accountIndex";
import { ZadarmaError, type Destination, type ProviderNumber, type RegistrationResult } from "./client";
import { DIAL_PREFIX, orderRule } from "../../shared/zadarmaPolicy";
import { assignmentPlan } from "../../shared/zadarmaProcess";
import { ZadarmaServiceError, assertRealActions, type ZadarmaDeps } from "./deps";
import type { DocGroupRow, NumberInput, OrderRow } from "./store";
import { meterNumberOrdered } from "./usageMeter";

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

/** País de un número contratado fuera (Zadarma no lo devuelve en la lista): por su prefijo. */
export const countryOf = (e164: string): string => {
  const digits = e164.replace(/\D/g, "");
  return Object.entries(DIAL_PREFIX).find(([, prefix]) => digits.startsWith(prefix))?.[0] ?? "ES";
};

const toInput = (p: ProviderNumber, caps: NumberCapabilities, prev: ZadarmaNumber | null): NumberInput => {
  const m = mapNumberStatus(p.status);
  return {
    e164: p.e164, country: prev?.country ?? countryOf(p.e164), destination: p.description ?? prev?.destination ?? null, status: m.status, providerStatus: p.status, capabilities: caps,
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

/** Sin el identificador del proveedor: el panel no necesita verlo. */
export const sanitizeGroup = (g: DocGroupRow): DocGroup => { const { providerGroupId: _p, ...rest } = g; return rest; };

/** Referencia en el índice global de una cuenta conectada con sus claves: huella de la CLAVE de API (nunca la clave ni el secreto). */
export const keyRef = (userKey: string): string => `key-${createHash("sha256").update(userKey).digest("hex").slice(0, 40)}`;

export class NumbersService {
  constructor(private readonly d: ZadarmaDeps) {}

  // ── Cuenta ───────────────────────────────────────────────────────────────────────

  async account() {
    const a = await this.d.store.account();
    return { ...a, mode: this.d.mode(), realActionsOpen: this.d.mode() === "simulated" ? true : this.d.realActionsOpen() };
  }

  /** Reserva global de una referencia (correo del titular o usuario del proveedor) para esta empresa. Falla cerrado. */
  private async claim(kind: RefKind, ref: string): Promise<void> {
    try {
      const r = await this.d.accountIndex.claim(this.d.tenantId(), ZADARMA_PROVIDER, kind, ref);
      if (r.ok) return;
      throw new ZadarmaServiceError("conflict", kind === "email" ? "Ese correo de titular ya está vinculado a otra empresa. Usa el correo propio de tu empresa o contacta con soporte." : r.reason === "tenant_has_other" ? "Esta empresa ya tiene otra cuenta de telefonía vinculada. Contacta con soporte." : "Esa cuenta de telefonía ya está vinculada a otra empresa.");
    } catch (e) {
      if (e instanceof ProviderIndexUnavailable) throw new ZadarmaServiceError("unavailable", "No se ha podido comprobar la titularidad de la cuenta de telefonía. No se ha guardado nada: inténtalo de nuevo en unos minutos.");
      throw e;
    }
  }

  /**
   * Alta de la cuenta de telefonía de la empresa a través del distribuidor. Recorre las tres respuestas documentadas:
   * id inmediato, código al correo (se introduce aquí) o enlace al correo (se refleja tal cual y se comprueba después).
   *
   * Titularidad: se reserva primero el correo del titular en el índice global (solo una empresa puede tenerlo); solo entonces
   * se puede localizar por correo una cuenta ya creada (p. ej. tras un timeout). El usuario del proveedor se reserva antes de
   * guardar sus claves (finishAccount). Un alta a medias queda en «registering» y se retoma; dos altas simultáneas no se pisan.
   */
  async registerAccount(holder: ZadarmaHolder): Promise<{ state: AccountState; confirmation: "code" | "link" | "unknown" }> {
    const bad = validHolder(holder);
    if (bad) throw new ZadarmaServiceError("invalid_input", bad);
    const cur = await this.d.store.account();
    if (cur.state === "active" || cur.state === "pending_code" || cur.state === "pending_link") throw new ZadarmaServiceError("conflict", "La empresa ya tiene una cuenta de telefonía en curso.");
    if (cur.state === "disconnected") throw new ZadarmaServiceError("conflict", "La cuenta de telefonía está desconectada: reconéctala con la misma clave de API (sigue reservada para esta empresa).");
    assertRealActions(this.d, "El alta de la cuenta de telefonía", "account_signup");
    if (!(await this.d.policy()).modalities.includes("reseller_api")) throw new ZadarmaServiceError("forbidden", "El alta desde Elephant no está habilitada: conecta una cuenta de Zadarma que ya tengas.");
    const partner = await this.d.partnerApi();
    if (!partner) throw new ZadarmaServiceError("precondition", "El acceso de distribuidor de Zadarma aún no está activo (solicitud #907940). Mientras tanto solo funciona el recorrido de prueba.");
    await this.claim("email", emailRef(holder.email));
    if (!(await this.d.store.beginRegistration(holder, this.d.mode(), 120))) throw new ZadarmaServiceError("conflict", "Ya hay un alta de la cuenta de telefonía en curso. Espera un momento y pulsa «Comprobar».");
    let r: RegistrationResult;
    try {
      // Si una petición anterior se perdió por timeout, la cuenta puede existir ya: se consulta antes de registrar otra vez.
      // El correo está reservado por esta empresa, así que lo que aparezca con él es suyo.
      const existing = await partner.findUser({ email: holder.email });
      if (existing) r = { kind: "created", userId: existing.id };
      else r = await partner.registerUser({ email: holder.email, firstName: holder.name, organization: holder.kind === "company" ? holder.name : undefined, country: holder.country.toUpperCase(), city: holder.city, address: holder.address, phone: holder.phone ?? undefined, language: "es", currency: "EUR" });
    } catch (e) {
      // Sin respuesta clara: se queda «registering» (la próxima comprobación localiza la cuenta). Un rechazo claro libera el alta.
      if (!(e instanceof ZadarmaError && e.uncertain)) await this.d.store.saveAccount({ state: "none", holder: null });
      throw this.fail(e);
    }
    if (r.kind === "created") {
      await this.finishAccount(r.userId);
      return { state: "active", confirmation: "unknown" };
    }
    await this.d.store.saveAccount({ holder, state: r.kind === "code" ? "pending_code" : "pending_link", confirmation: r.kind, providerUserId: null, mode: this.d.mode() });
    return { state: r.kind === "code" ? "pending_code" : "pending_link", confirmation: r.kind };
  }

  /**
   * Vincula una cuenta de Zadarma que la empresa YA tenía, con sus propias claves (sin pasar por el distribuidor).
   * Orden: se comprueban las claves contra Zadarma (saldo) → se reserva la cuenta en el índice global (una cuenta, una empresa;
   * la referencia deriva de un hash de la clave, nunca la clave) → solo entonces se guardan en la bóveda y se activa.
   */
  async connectExistingAccount(c: { userKey: string; userSecret: string }) {
    const userKey = (c.userKey ?? "").trim();
    const userSecret = (c.userSecret ?? "").trim();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(userKey) || !/^[A-Za-z0-9_-]{8,128}$/.test(userSecret)) throw new ZadarmaServiceError("invalid_input", "Las claves no tienen el formato de Zadarma. Cópialas de Ajustes › Integraciones y API.");
    const cur = await this.d.store.account();
    if (cur.state === "active") throw new ZadarmaServiceError("conflict", "La empresa ya tiene una cuenta de telefonía activa.");
    // Reconexión: la cuenta sigue reservada; solo vale la MISMA clave de API (lo único que la identifica sin acceso de distribuidor).
    if (cur.state === "disconnected" && cur.providerUserId !== keyRef(userKey)) throw new ZadarmaServiceError("conflict", "Esa clave de API no es la de la cuenta que había conectada y no se puede acreditar que sea la misma cuenta. Contacta con soporte para cambiar de cuenta.");
    if (cur.state === "pending_code" || cur.state === "pending_link" || cur.state === "registering") throw new ZadarmaServiceError("conflict", "Hay un alta de cuenta en curso: termínala o espera a que se resuelva antes de conectar otra.");
    if (!(await this.d.policy()).modalities.includes("existing_account")) throw new ZadarmaServiceError("forbidden", "La conexión de cuentas está deshabilitada en este momento.");
    assertRealActions(this.d, "La conexión de la cuenta de telefonía", "connect");
    let bal: { balance: number; currency: string };
    try {
      bal = await this.d.apiWith({ userKey, userSecret }).balance();
    } catch (e) {
      if (e instanceof ZadarmaError && e.kind === "auth") throw new ZadarmaServiceError("invalid_input", "Zadarma no acepta esas claves. Revísalas en Ajustes › Integraciones y API.");
      throw this.fail(e);
    }
    const ref = keyRef(userKey);
    await this.claim("user", ref);
    await this.d.saveCredentials({ userKey, userSecret }, "system:zadarma");
    await this.d.store.saveAccount({ state: "active", providerUserId: ref, mode: this.d.mode(), balance: bal.balance, currency: bal.currency });
    // Requisito previo del aviso de llamadas: la numeración se sincroniza justo al conectar (un fallo aquí no deshace la conexión;
    // la guarda `readyForWebhook` seguirá diciendo que falta la sincronización).
    await this.syncNumbers().catch(() => undefined);
    return { state: "active" as AccountState };
  }

  /**
   * Desconecta la cuenta: retira las claves de la bóveda y la deja «desconectada». NO toca la cuenta de Zadarma, los números, sus
   * asignaciones a módulos ni la reserva de titularidad en el índice global. Primero se marca el estado y después se borran las claves:
   * si el borrado fallara, la cuenta ya no se muestra activa y repetir la desconexión lo completa (es idempotente).
   */
  async disconnectAccount(actor: string) {
    const cur = await this.d.store.account();
    if (cur.state !== "active" && cur.state !== "disconnected") throw new ZadarmaServiceError("precondition", "No hay una cuenta de telefonía conectada.");
    if (cur.state === "active") await this.d.store.saveAccount({ state: "disconnected" });
    await this.d.clearCredentials(actor);
    return { state: "disconnected" as AccountState };
  }

  /**
   * Cambia las claves de la cuenta ya conectada. Solo se admite la MISMA clave de API con otro secreto (la huella de la clave es lo
   * único que identifica la cuenta sin acceso de distribuidor). Una clave distinta no se puede acreditar como la misma cuenta:
   * se rechaza y se deriva a soporte, y no se toca nada de lo guardado.
   */
  async replaceCredentials(c: { userKey: string; userSecret: string }) {
    const userKey = (c.userKey ?? "").trim();
    const userSecret = (c.userSecret ?? "").trim();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(userKey) || !/^[A-Za-z0-9_-]{8,128}$/.test(userSecret)) throw new ZadarmaServiceError("invalid_input", "Las claves no tienen el formato de Zadarma. Cópialas de Ajustes › Integraciones y API.");
    const cur = await this.d.store.account();
    if (cur.state !== "active") throw new ZadarmaServiceError("precondition", "Primero conecta o activa la cuenta de telefonía.");
    assertRealActions(this.d, "El cambio de claves de la cuenta de telefonía", "credentials");
    if (cur.providerUserId !== keyRef(userKey)) throw new ZadarmaServiceError("conflict", "Esa clave de API no es la de la cuenta conectada y no se puede acreditar que sea la misma cuenta. Contacta con soporte para cambiar de cuenta.");
    try {
      await this.d.apiWith({ userKey, userSecret }).balance();
    } catch (e) {
      if (e instanceof ZadarmaError && e.kind === "auth") throw new ZadarmaServiceError("invalid_input", "Zadarma no acepta esas claves. No se ha cambiado nada.");
      throw this.fail(e);
    }
    await this.d.saveCredentials({ userKey, userSecret }, "system:zadarma");
    return { state: "active" as AccountState };
  }

  /** Confirma el correo con el código que Zadarma envió a la persona titular. */
  async confirmAccount(code: string) {
    const a = await this.d.store.account();
    if (a.state !== "pending_code" || !a.holder) throw new ZadarmaServiceError("precondition", "No hay ninguna confirmación por código pendiente.");
    assertRealActions(this.d, "La confirmación de la cuenta de telefonía", "account_signup");
    const partner = await this.d.partnerApi();
    if (!partner) throw new ZadarmaServiceError("precondition", "El acceso de distribuidor de Zadarma aún no está activo.");
    await this.claim("email", emailRef(a.holder.email));
    try {
      const r = await partner.confirmRegistration(a.holder.email, code.trim());
      await this.finishAccount(r.userId);
    } catch (e) {
      throw this.fail(e);
    }
    return { state: "active" as AccountState };
  }

  /** Cuando Zadarma exige abrir un enlace del correo (o el alta quedó a medias): comprueba si ya se completó. */
  async refreshAccount() {
    const a = await this.d.store.account();
    if (a.state === "active" || !a.holder || a.state === "none" || a.state === "rejected" || a.state === "disconnected") return { state: a.state };
    if (a.state === "pending_code") return { state: a.state };
    const partner = await this.d.partnerApi();
    if (!partner) return { state: a.state };
    await this.claim("email", emailRef(a.holder.email));
    try {
      const u = await partner.findUser({ email: a.holder.email });
      if (u?.active) await this.finishAccount(u.id);
      else if (u && a.state === "registering") await this.d.store.saveAccount({ state: "pending_link", confirmation: "unknown" });
    } catch (e) {
      throw this.fail(e);
    }
    return { state: (await this.d.store.account()).state };
  }

  /** Último paso del alta: comprueba la titularidad, reserva el usuario y SOLO ENTONCES guarda las claves. */
  private async finishAccount(userId: string) {
    const partner = (await this.d.partnerApi())!;
    const a = await this.d.store.account();
    const reject = async (msg: string) => {
      await this.d.store.saveAccount({ state: "rejected", providerUserId: null });
      return new ZadarmaServiceError("conflict", msg);
    };
    if (a.providerUserId && a.providerUserId !== userId) throw await reject("La cuenta de telefonía que devuelve Zadarma no coincide con la ya vinculada a esta empresa.");
    // Evidencia de titularidad: el usuario existe y su correo es el del titular que esta empresa reservó.
    const user = await partner.findUser({ id: userId });
    if (!user || !a.holder || user.email.trim().toLowerCase() !== a.holder.email.trim().toLowerCase()) throw await reject("La cuenta de Zadarma no corresponde al correo del titular de esta empresa. No se ha vinculado.");
    try {
      await this.claim("user", userId);
    } catch (e) {
      if (e instanceof ZadarmaServiceError && e.code === "conflict") throw await reject(e.message);
      throw e;
    }
    const keys = await partner.userApiKeys(userId);
    if (!keys) throw new ZadarmaServiceError("unavailable", "Zadarma ha activado la cuenta pero no entrega las claves de acceso todavía. Vuelve a comprobar en unos minutos.");
    await this.d.saveCredentials(keys, "system:zadarma");
    await this.d.store.saveAccount({ state: "active", providerUserId: userId, mode: this.d.mode() });
    await this.refreshBalance().catch(() => undefined);
    await this.syncNumbers().catch(() => undefined);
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
      // Pedidos de este número: se enlazan y avanzan con el estado real; el módulo elegido al pedir se asigna aunque la persona haya cerrado el panel.
      for (const o of await this.d.store.orders()) {
        if (o.e164 !== p.e164 || !["submitting", "uncertain", "submitted", "active"].includes(o.state)) continue;
        const next = p.status === "on" ? "active" : "submitted";
        if (o.numberId == null || o.state !== next) await this.d.store.updateOrder(o.id, { numberId: id, state: next, error: null });
        if (o.module) await this.d.store.assign(id, o.module, null, o.requestedBy);
      }
    }
    // Marca de la última sincronización completa: la exige la guarda del aviso de llamadas (webhookReadiness.ts).
    await this.d.store.setSetting("numbering", { syncedAt: this.d.now().toISOString(), count: provider.length });
    return { updated };
  }

  /**
   * Pide un número. Seguro frente a repeticiones y a respuestas inciertas (ver reglas arriba). Con `module`, deja el número
   * asignado a ese módulo (p. ej. WhatsApp) en cuanto exista, aunque siga reservado o pendiente de documentos. Si el destino exige
   * documentación del titular, hace falta un grupo de documentos DE ESTA EMPRESA, de ese destino, subido y no rechazado; el grupo
   * queda vinculado al pedido (un grupo no sirve para dos pedidos distintos).
   */
  async orderNumber(i: { directionId: string; numberId: string; e164: string; country?: string; period?: "month" | "3month"; receiveSms?: boolean; docGroupId?: number; module?: ZadarmaModule; actor: number | null }) {
    if (!/^\+\d{6,15}$/.test(i.e164)) throw new ZadarmaServiceError("invalid_input", "Número no válido.");
    const acc = await this.d.store.account();
    if (acc.state !== "active") throw new ZadarmaServiceError("precondition", "Antes hay que activar la cuenta de telefonía de la empresa.");
    // Antes de cualquier otra cosa: ni con la cuenta propia se pide un número donde no está permitido (España, entre otros).
    const rule = orderRule(await this.d.policy(), (i.country ?? acc.holder?.country ?? "ES").toUpperCase(), i.e164);
    const already = await this.d.store.numberByE164(i.e164);
    if (!rule.orderable && !(already && already.status !== "released" && already.status !== "failed")) throw new ZadarmaServiceError("forbidden", rule.reason!);
    assertRealActions(this.d, "La contratación de números", "numbers");
    const existing = await this.d.store.numberByE164(i.e164);
    if (existing && existing.status !== "released" && existing.status !== "failed") {
      if (i.module) await this.d.store.assign(existing.id, i.module, null, i.actor);
      return { order: null, number: existing, outcome: "already_yours" as const };
    }
    const country = (i.country ?? acc.holder?.country ?? "ES").toUpperCase();
    const dest = (await this.guardApi((api) => api.destinations(country, i.directionId)))[0] as Destination | undefined;
    if (!dest) throw new ZadarmaServiceError("invalid_input", "Ese destino no existe en Zadarma.");
    const needsDocs = dest.restrictions.upload.length > 0;
    let group: Awaited<ReturnType<ZadarmaDeps["store"]["docGroup"]>> = null;
    if (i.docGroupId != null) {
      group = await this.d.store.docGroup(i.docGroupId);
      if (!group) throw new ZadarmaServiceError("not_found", "Ese grupo de documentos no es de tu empresa.");
      if (group.directionId !== i.directionId) throw new ZadarmaServiceError("invalid_input", "Ese grupo de documentos es de otro destino.");
      if (!group.providerGroupId) throw new ZadarmaServiceError("precondition", "El grupo de documentos aún no está creado en Zadarma.");
    }
    if (needsDocs) {
      if (!group) throw new ZadarmaServiceError("precondition", "Este destino exige documentación del titular: súbela antes de pedir el número.");
      if (group.state === "draft" || group.state === "incomplete") throw new ZadarmaServiceError("precondition", "Faltan documentos o datos del titular. Complétalos antes de pedir el número.");
      if (group.state === "rejected") throw new ZadarmaServiceError("precondition", "Zadarma ha rechazado la documentación. Corrígela antes de pedir el número.");
    }
    const { order, created } = await this.d.store.beginOrder({
      key: orderKey(i.e164, i.period === "3month" ? "yearly" : "monthly"), e164: i.e164, period: i.period === "3month" ? "yearly" : "monthly",
      country, directionId: i.directionId, module: i.module ?? null, docGroupId: group?.id ?? null,
      priceSetup: dest.setupFee ?? null, pricePeriod: dest.monthlyFee ?? null, requestedBy: i.actor,
    });
    if (!created) {
      // Pedido ya enviado o dudoso: se comprueba, nunca se repite la compra.
      return { order: await this.reconcileOrder(order.id), number: await this.d.store.numberByE164(i.e164), outcome: "in_progress" as const };
    }
    if (group) {
      if (group.orderId != null && group.orderId !== order.id) {
        await this.d.store.updateOrder(order.id, { state: "failed", error: "El grupo de documentos ya está vinculado a otro pedido." });
        throw new ZadarmaServiceError("conflict", "Ese grupo de documentos ya está vinculado a otro pedido. Crea otro para este número.");
      }
      await this.d.store.updateDocGroup(group.id, { orderId: order.id });
    }
    const api = await this.d.api();
    // El número elegido debe seguir libre y ser el que el proveedor ofrece con ese identificador (coste y destino coherentes).
    const avail = await api.availableNumbers(i.directionId).catch(() => null);
    if (avail && !avail.some((a) => a.id === i.numberId && a.e164 === i.e164)) {
      await this.d.store.updateOrder(order.id, { state: "failed", error: "El número ya no está disponible." });
      if (group) await this.d.store.updateDocGroup(group.id, { orderId: null });
      throw new ZadarmaServiceError("conflict", "Ese número ya no está disponible. Elige otro.");
    }
    try {
      const r = await api.orderNumber({ numberId: i.numberId, directionId: i.directionId, documentsGroupId: group?.providerGroupId ?? undefined, receiveSms: i.receiveSms, period: i.period });
      await this.d.store.updateOrder(order.id, { state: r.activated ? "active" : "submitted" });
      meterNumberOrdered();
    } catch (e) {
      if (e instanceof ZadarmaError && e.uncertain) {
        await this.d.store.updateOrder(order.id, { state: "uncertain", error: "Zadarma no respondió: se comprueba su estado antes de repetir." });
        const o = await this.reconcileOrder(order.id);
        const num = await this.d.store.numberByE164(i.e164);
        if (num && i.module) await this.d.store.assign(num.id, i.module, null, i.actor);
        return { order: o, number: num, outcome: o?.state === "failed" ? ("not_found" as const) : ("uncertain" as const) };
      }
      await this.d.store.updateOrder(order.id, { state: "failed", error: e instanceof ZadarmaError ? e.providerMessage ?? e.message : "Error" });
      if (group) await this.d.store.updateDocGroup(group.id, { orderId: null });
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
    if (o.state === "uncertain") {
      await this.d.store.updateOrder(orderId, { state: "failed", error: "Zadarma no tiene este número en la cuenta: no se ha cobrado. Puedes volver a pedirlo." });
      if (o.docGroupId != null) await this.d.store.updateDocGroup(o.docGroupId, { orderId: null });
    }
    return this.d.store.order(orderId);
  }

  async setAutorenew(numberId: number, on: boolean) {
    assertRealActions(this.d, "La renovación de números", "numbers");
    const n = await this.mustNumber(numberId);
    await this.guardApi((api) => api.setAutorenew(n.e164, on));
    await this.syncNumbers();
  }

  // ── Asignaciones ─────────────────────────────────────────────────────────────────

  /** Asigna el número a un módulo. Los números aún no activos pueden asignarse (intención) pero no cuentan como «listos». */
  async assign(numberId: number, module: ZadarmaModule, target: string | null, actor: number | null, o: { confirmReplace?: boolean } = {}) {
    const n = await this.mustNumber(numberId);
    if (n.status === "released" || n.status === "failed" || n.status === "suspended") throw new ZadarmaServiceError("precondition", "Este número no está disponible para asignar.");
    const e = eligibleFor(module, n);
    if (!e.ok && n.status === "active") throw new ZadarmaServiceError("precondition", e.reason);
    // Las llamadas entrantes solo las contesta un servicio: sustituir la ruta existente exige confirmación explícita
    const plan = assignmentPlan(n.assignments.map((a) => a.module), module);
    if (plan.replaces.length) {
      const names = plan.replaces.map((m) => MODULE_LABELS[m]).join(" y ");
      if (!o.confirmReplace) throw new ZadarmaServiceError("conflict", `Este número ya contesta las llamadas con ${names}. Si continúas, dejará de hacerlo y las contestará ${MODULE_LABELS[module]}. Confirma el cambio para sustituirlo.`);
      for (const m of plan.replaces) await this.d.store.unassign(numberId, m);
    }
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
    // Pedido de un +34 para WhatsApp aún en marcha (o ya completado y sin conectar): sobrevive a cerrar y volver a abrir el panel.
    const orders = (await this.d.store.orders()).filter((o) => o.module === "whatsapp" && o.state !== "failed" && o.state !== "cancelled");
    const groups = await this.d.store.docGroups();
    const pending = orders.sort((x, y) => y.id - x.id)[0] ?? null;
    return {
      mode: this.d.mode(),
      accountState: account.state,
      order: pending ? { ...pending, docGroup: groups.find((g) => g.id === pending.docGroupId) ? sanitizeGroup(groups.find((g) => g.id === pending.docGroupId)!) : null } : null,
      selected: mine,
      /** Número propio indicado en el asistente (no es de Zadarma): no significa que WhatsApp esté conectado. */
      compatibleNumber: (await this.d.store.getSetting<{ compatibleNumber?: string | null }>("onboarding"))?.compatibleNumber ?? null,
      orderingCountries: (await this.d.policy()).orderingCountries,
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

/**
 * Titularidad (solo lectura, solo base de datos de LA empresa de `deps`): números SINCRONIZADOS de su cuenta de telefonía y
 * vigentes (activos o suspendidos; no los pedidos sin confirmar, fallidos ni liberados). Un número que no aparece aquí no se asocia a
 * la empresa: tener un número en la mano no prueba que sea suyo. No llama al proveedor ni cambia nada.
 */
export async function companyNumbers(d: ZadarmaDeps): Promise<string[]> {
  return (await d.store.numbers()).filter((n) => n.status === "active" || n.status === "suspended").map((n) => n.e164);
}

/** ¿El número pertenece a la cuenta de telefonía de esta empresa? Compara solo dígitos (con o sin «+», espacios o guiones). */
export async function numberBelongsToCompany(d: ZadarmaDeps, e164: string): Promise<boolean> {
  const want = e164.replace(/\D/g, "");
  if (!want) return false;
  return (await companyNumbers(d)).some((n) => n.replace(/\D/g, "") === want);
}
