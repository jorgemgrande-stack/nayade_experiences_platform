/**
 * Zadarma SIMULADO: mismo contrato que HttpZadarmaClient, con respuestas coherentes con el OpenAPI y la documentación oficial
 * (docs/zadarma/REFERENCIA_API.md) y con los fallos que dejan al cliente a medias. Es lo que usa el recorrido de prueba mientras
 * no haya acceso de distribuidor (ticket #907940) y lo que nunca se presenta como «activo» al cliente: el panel marca el modo.
 *
 * No hace ninguna llamada de red, no compra, no recarga y no envía nada.
 */
import {
  ZadarmaError, toE164,
  type AvailableNumber, type Destination, type IvrScenarioInput, type OrderInput, type ProviderCredentials, type ProviderNumber, type ProviderUser, type RedirectionInput,
  type RegisterInput, type RegistrationResult, type SmsSendResult, type ZadarmaApi,
} from "./client";

export interface SimScenario {
  /** Cómo responde el alta de cliente: id inmediato, código al correo o enlace al correo. */
  registration: "created" | "code" | "link";
  /** Números que ya no están disponibles cuando se piden. */
  unavailable: Set<string>;
  /** Resultado de los pedidos siguientes: activo, reservado o a la espera de documentos. */
  orderOutcome: "active" | "reserved" | "docs";
  /** Siguiente pedido: se ejecuta en el proveedor pero la respuesta se pierde (timeout), o ni siquiera llega a ejecutarse. */
  nextOrderTimeout: null | "executed" | "lost";
  /** Números (sin símbolos) a los que el proveedor deniega SMS en la propia petición. */
  smsDenied: Set<string>;
  /** Faltan permisos de distribuidor. */
  notDistributor: boolean;
}
export const defaultScenario = (): SimScenario => ({ registration: "code", unavailable: new Set(), orderOutcome: "active", nextOrderTimeout: null, smsDenied: new Set(), notDistributor: false });

const DEST: Destination[] = [
  { id: "3001", country: "ES", areaCode: "91", name: "Madrid (91)", setupFee: 0, monthlyFee: 2.5, currency: "EUR", receiveSms: false, isToll: false, restrictions: { upload: [], specify: [] } },
  { id: "3002", country: "ES", areaCode: "93", name: "Barcelona (93)", setupFee: 3, monthlyFee: 3, currency: "EUR", receiveSms: false, isToll: false, restrictions: { upload: ["Pasaporte o DNI (ambas caras)", "Justificante de domicilio de menos de 6 meses"], specify: ["Domicilio en la provincia del número"] } },
  { id: "3003", country: "ES", areaCode: "6", name: "Móvil (6)", setupFee: 5, monthlyFee: 6, currency: "EUR", receiveSms: true, isToll: false, restrictions: { upload: ["Pasaporte o DNI (ambas caras)"], specify: [] } },
];
const POOL: Record<string, string[]> = { "3001": ["34910000011", "34910000012", "34910000013"], "3002": ["34930000021", "34930000022"], "3003": ["34600000031", "34600000032"] };

export class SimulatedZadarmaClient implements ZadarmaApi {
  readonly scenario: SimScenario = defaultScenario();
  /** Registro de lo que «se haría» en el proveedor (para comprobar que no hay compras duplicadas). */
  readonly ledger: Array<{ op: string; detail: Record<string, unknown> }> = [];
  private numbers: ProviderNumber[] = [];
  private users: Array<ProviderUser & { code: string | null; confirmed: boolean }> = [];
  private ext: Array<{ number: string; name: string | null }> = [{ number: "100", name: "Recepción" }];
  private sip: Map<string, string> = new Map();
  balanceValue = 0;
  constructor(private readonly clock: () => Date = () => new Date(), private readonly idBase = 12000 + Math.floor(Math.random() * 80000)) {}

  private guard(distributor = false) {
    if (distributor && this.scenario.notDistributor) throw new ZadarmaError("not_distributor", "Estas claves no tienen acceso de distribuidor.");
  }

  async balance() { return { balance: this.balanceValue, currency: "EUR" }; }
  async price(number: string) { return { prefix: "34", description: `España (${number})`, price: 0.02, currency: "EUR" }; }
  async countries() { return [{ iso: "ES", name: "España", code: "34" }]; }
  async destinations(country: string, directionId?: string) { return DEST.filter((d) => d.country === country && (!directionId || d.id === directionId)); }
  async availableNumbers(directionId: string, mask?: string): Promise<AvailableNumber[]> {
    return (POOL[directionId] ?? []).filter((n) => !this.scenario.unavailable.has(n) && !this.numbers.some((x) => x.e164 === toE164(n)) && (!mask || n.includes(mask))).map((n) => ({ id: `sim-${n}`, directionId, e164: toE164(n) }));
  }
  async orderNumber(i: OrderInput) {
    this.guard();
    const raw = (i.numberId ?? "").replace(/^sim-/, "");
    const dest = DEST.find((d) => d.id === i.directionId);
    if (!dest || !raw) throw new ZadarmaError("bad_request", "Destino o número no válido.", "Wrong direction");
    if (this.scenario.unavailable.has(raw) || this.numbers.some((x) => x.e164 === toE164(raw))) throw new ZadarmaError("bad_request", "El número ya no está disponible.", "Number is not available");
    const t = this.scenario.nextOrderTimeout;
    this.scenario.nextOrderTimeout = null;
    if (t === "lost") throw new ZadarmaError("timeout", "Zadarma no respondió a tiempo.");
    const outcome = this.scenario.orderOutcome;
    const status = outcome === "reserved" ? "reserved_on" : outcome === "docs" || (dest.restrictions.upload.length && !i.documentsGroupId) ? "checking_upload" : "on";
    this.numbers.push({
      e164: toE164(raw), status, description: dest.name, monthlyFee: dest.monthlyFee, currency: dest.currency, stopDate: new Date(this.clock().getTime() + 30 * 864e5).toISOString().slice(0, 19).replace("T", " "),
      autorenew: false, receiveSms: dest.receiveSms && !!i.receiveSms, sip: null,
    });
    this.ledger.push({ op: "order", detail: { number: raw, direction: i.directionId } });
    if (t === "executed") throw new ZadarmaError("timeout", "Zadarma no respondió a tiempo.");
    return { e164: toE164(raw), reserved: status.startsWith("reserved"), activated: status === "on" };
  }
  async listNumbers() { return this.numbers.map((n) => ({ ...n })); }
  /** Prueba: el proveedor termina de tramitar (documentos aprobados, pago recibido…). */
  advance(e164: string, status: string) { const n = this.numbers.find((x) => x.e164 === e164); if (n) n.status = status; }
  async prolongNumber(number: string, months: number) { this.ledger.push({ op: "prolong", detail: { number, months } }); return { stopDate: null }; }
  async setAutorenew(number: string, on: boolean) { const n = this.numbers.find((x) => x.e164 === toE164(number)); if (n) n.autorenew = on; }
  async setReceiveSms(number: string, on: boolean) {
    const n = this.numbers.find((x) => x.e164 === toE164(number));
    if (!n) throw new ZadarmaError("bad_request", "Número desconocido.", "Número desconocido.");
    const dest = DEST.find((d) => (POOL[d.id] ?? []).includes(number.replace(/\D/g, "")));
    if (on && !dest?.receiveSms) throw new ZadarmaError("bad_request", "Este número no admite recepción de SMS.", "Este número no admite recepción de SMS.");
    n.receiveSms = on;
  }
  async setNumberSip(number: string, sip: string) { this.sip.set(toE164(number), sip); const n = this.numbers.find((x) => x.e164 === toE164(number)); if (n) n.sip = sip; }
  async documentIssues() { return []; }
  async listExtensions() { return this.ext.map((e) => e.number); }
  async extensionInfo(ext: string) { const e = this.ext.find((x) => x.number === ext); if (!e) throw new ZadarmaError("bad_request", "Extensión desconocida.", "Extensión desconocida."); return { number: e.number, name: e.name, callerId: null, recording: null }; }
  async createExtensions(start: number | "any", quantity: number) {
    const out: Array<{ number: string }> = [];
    let n = start === "any" ? 100 : start;
    while (out.length < quantity) { if (!this.ext.some((e) => e.number === String(n))) { this.ext.push({ number: String(n), name: null }); out.push({ number: String(n) }); } n++; }
    return out;
  }
  async setExtensionRecording() {}
  async setRedirection(i: RedirectionInput) { this.ledger.push({ op: "redirection", detail: { ...i } }); }
  async createIvr() { return { menuId: "1" }; }
  async createScenario(menuId: string, pushButton: number, i: IvrScenarioInput) { this.ledger.push({ op: "scenario", detail: { menuId, pushButton, title: i.title } }); return { scenarioId: String(this.ledger.length) }; }
  async createExtLine(name: string) { this.ledger.push({ op: "ext_line", detail: { name } }); return { id: "1" }; }
  async callback(from: string, to: string) { this.ledger.push({ op: "callback", detail: { from, to } }); return { time: Math.floor(this.clock().getTime() / 1000) }; }
  async recordingLink(pbxCallId: string) { return { links: [`https://api.zadarma.example/simulado/${pbxCallId}.mp3`], validUntil: null }; }
  async setCallWebhook() {}
  async setSmsWebhook() {}
  async webrtcKey() { return { key: "simulado-clave-webrtc" }; }
  // Simulado: solo los números con SMS (móviles) figuran como remitente.
  async smsSenders(phone: string) { const n = this.numbers.find((x) => x.e164 === toE164(phone)); return n && n.status === "on" && n.receiveSms ? [n.e164.replace("+", "")] : []; }
  async sendSms(numbers: string[], message: string, sender?: string): Promise<SmsSendResult> {
    const denied = numbers.filter((n) => this.scenario.smsDenied.has(n.replace(/\D/g, ""))).map((n) => ({ number: n.replace(/\D/g, ""), reason: "Destino no permitido (simulado)" }));
    const ok = numbers.length - denied.length;
    this.ledger.push({ op: "sms", detail: { numbers, sender, length: message.length } });
    return { messages: ok, cost: ok * 0.06, currency: "EUR", denied };
  }
  async resellerInfo() { this.guard(true); return { balance: 100, currency: "EUR" }; }
  async registerUser(i: RegisterInput): Promise<RegistrationResult> {
    this.guard(true);
    const existing = this.users.find((u) => u.email === i.email);
    if (existing) throw new ZadarmaError("bad_request", "Ya existe una cuenta con este correo.", "Ya existe una cuenta con este correo.");
    const id = String(this.idBase + this.users.length);
    const mode = this.scenario.registration;
    this.users.push({ id, email: i.email, balance: 0, currency: "EUR", active: mode === "created", allowApi: true, code: mode === "code" ? "483920" : null, confirmed: mode === "created" });
    this.ledger.push({ op: "register", detail: { email: i.email, mode } });
    return mode === "created" ? { kind: "created", userId: id } : { kind: mode };
  }
  /** Prueba: la persona abre el enlace del correo. */
  clickLink(email: string) { const u = this.users.find((x) => x.email === email); if (u) { u.confirmed = true; u.active = true; } }
  async confirmRegistration(email: string, code: string) {
    this.guard(true);
    const u = this.users.find((x) => x.email === email);
    if (!u || !u.code || u.code !== code) throw new ZadarmaError("bad_request", "Código no válido.", "Código no válido.");
    u.confirmed = true; u.active = true;
    return { userId: u.id };
  }
  async findUser(by: { id?: string; email?: string }) {
    this.guard(true);
    const u = this.users.find((x) => (by.id && x.id === by.id) || (by.email && x.email === by.email));
    return u && u.confirmed ? { id: u.id, email: u.email, balance: u.balance, currency: u.currency, active: u.active, allowApi: u.allowApi } : null;
  }
  async topupUser(userId: string, amount: number) { this.guard(true); const u = this.users.find((x) => x.id === userId); if (u) u.balance = (u.balance ?? 0) + amount; this.ledger.push({ op: "topup", detail: { userId, amount } }); }
  async userApiKeys(userId: string): Promise<ProviderCredentials | null> { this.guard(true); return this.users.some((x) => x.id === userId && x.confirmed) ? { userKey: `sim-key-${userId}`, userSecret: `sim-secret-${userId}` } : null; }
  async addContactPhone() { this.guard(true); return { id: "1", proved: false }; }
  async proveContactPhone() { this.guard(true); }
  async confirmContactPhone() { this.guard(true); }
}
