/**
 * Zadarma SIMULADO: mismo contrato que HttpZadarmaClient, con respuestas coherentes con el OpenAPI y la documentación oficial
 * (docs/zadarma/REFERENCIA_API.md) y con los fallos que dejan al cliente a medias. Es lo que usa el recorrido de prueba mientras
 * no haya acceso de distribuidor (ticket #907940) y lo que nunca se presenta como «activo» al cliente: el panel marca el modo.
 *
 * No hace ninguna llamada de red, no compra, no recarga y no envía nada.
 */
import {
  ZadarmaError, toE164,
  type AvailableNumber, type CallStat, type TariffInfo, type TariffCatalog, type Destination, type DocumentGroupInput, type DocumentGroupValidity, type IvrScenarioInput, type UploadFile, type OrderInput, type ProviderCredentials, type ProviderNumber, type ProviderUser, type RedirectionInput,
  type RegisterInput, type RegistrationResult, type ResellerAccount, type ResellerClient, type ResellerClientPage, type SmsSendResult, type ZadarmaApi,
} from "./client";
import { meterSms } from "./usageMeter";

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
  /** Siguiente alta de cliente: se ejecuta en el proveedor pero la respuesta se pierde (timeout), o ni llega a ejecutarse. */
  nextRegistrationTimeout: null | "executed" | "lost";
  /** Operaciones que fallan UNA vez con «no disponible» (para probar fallos a medias): createExtensions, createIvr, createScenario, setRedirection… */
  failOnce: Set<string>;
  /** Las próximas N lecturas fallan con «no disponible» (error pasajero del proveedor). */
  transientFailures: number;
  /** Las próximas N lecturas responden que se ha superado el límite de peticiones. */
  rateLimited: number;
  /** No queda numeración en ningún destino. */
  noNumbering: boolean;
}
export const defaultScenario = (): SimScenario => ({ registration: "code", unavailable: new Set(), orderOutcome: "active", nextOrderTimeout: null, smsDenied: new Set(["34699000000"]), notDistributor: false, nextRegistrationTimeout: null, failOnce: new Set(), transientFailures: 0, rateLimited: 0, noNumbering: false });

const DEST: Destination[] = [
  { id: "3001", country: "ES", areaCode: "91", name: "Madrid (91)", setupFee: 0, monthlyFee: 2.5, currency: "EUR", receiveSms: false, isToll: false, restrictions: { upload: [], specify: [] } },
  { id: "3002", country: "ES", areaCode: "93", name: "Barcelona (93)", setupFee: 3, monthlyFee: 3, currency: "EUR", receiveSms: false, isToll: false, restrictions: { upload: ["Pasaporte o DNI (ambas caras)", "Justificante de domicilio de menos de 6 meses"], specify: ["Domicilio en la provincia del número"] } },
  { id: "3003", country: "ES", areaCode: "6", name: "Móvil (6)", setupFee: 5, monthlyFee: 6, currency: "EUR", receiveSms: true, isToll: false, restrictions: { upload: ["Pasaporte o DNI (ambas caras)"], specify: [] } },
];
const DEST_FOREIGN: Destination[] = [
  { id: "4001", country: "PT", areaCode: "21", name: "Lisboa (21) · ejemplo", setupFee: 0, monthlyFee: 4, currency: "EUR", receiveSms: false, isToll: false, restrictions: { upload: ["Documento de identidad"], specify: [] } },
  { id: "4002", country: "DE", areaCode: "30", name: "Berlín (30) · ejemplo", setupFee: 1, monthlyFee: 5, currency: "EUR", receiveSms: true, isToll: false, restrictions: { upload: [], specify: [] } },
  { id: "4003", country: "DE", areaCode: "800", name: "Número gratuito (800) · ejemplo", setupFee: 2, monthlyFee: 12, currency: "EUR", receiveSms: false, isToll: true, restrictions: { upload: [], specify: [] } },
];
const POOL: Record<string, string[]> = { "3001": ["34910000011", "34910000012", "34910000013"], "3002": ["34930000021", "34930000022"], "3003": ["34600000031", "34600000032"] };

/** Usuarios del distribuidor: UNA sola lista compartida por todas las empresas, como en el distribuidor real. */
export interface SimUser extends ProviderUser { code: string | null; confirmed: boolean }
/** Código de confirmación del correo en el recorrido simulado (la pantalla lo muestra solo en modo simulado). */
export const SIM_CONFIRM_CODE = "483920";

export class SimDirectory {
  readonly users: SimUser[] = [];
  private nextId = 12000 + Math.floor(Math.random() * 80000);
  newId() { return String(this.nextId++); }
}

interface SimGroup { id: string; input: DocumentGroupInput; files: Map<string, { name: string; size: number; verified: boolean }>; issues: Array<{ type: string | null; message: string }> }

/** Un secreto que empieza así se trata como clave rechazada (para probar el cambio de claves sin proveedor). */
export const SIM_BAD_SECRET = "sim-invalida";

/**
 * Situaciones de prueba del recorrido simulado. En la aplicación local se activan con la variable ZADARMA_SIM_SCENARIO
 * (nombres separados por comas), que se aplica al crear el proveedor simulado de cada empresa (reiniciar para cambiarla).
 */
export const SIM_SCENARIOS: Record<string, (c: SimulatedZadarmaClient) => void> = {
  reseller_signup: (c) => { c.scenario.registration = "created"; },
  pending_confirmation: (c) => { c.scenario.registration = "link"; },
  no_balance: (c) => c.setBalance(0),
  low_balance: (c) => c.setBalance(1),
  no_numbering: (c) => { c.scenario.noNumbering = true; },
  external_number: (c) => { c.contractExternally(); },
  insufficient_permissions: (c) => { c.scenario.notDistributor = true; },
  temporary_errors: (c) => { c.scenario.transientFailures = 2; },
  provider_down: (c) => { c.scenario.transientFailures = Number.MAX_SAFE_INTEGER; },
  rate_limit: (c) => { c.scenario.rateLimited = 1; },
};
export function applySimScenarios(c: SimulatedZadarmaClient, names: string): void {
  for (const n of names.split(",").map((x) => x.trim())) if (Object.hasOwn(SIM_SCENARIOS, n)) SIM_SCENARIOS[n](c);
}

export class SimulatedZadarmaClient implements ZadarmaApi {
  readonly scenario: SimScenario = defaultScenario();
  /** Registro de lo que «se haría» en el proveedor (para comprobar que no hay compras duplicadas). */
  readonly ledger: Array<{ op: string; detail: Record<string, unknown> }> = [];
  private numbers: ProviderNumber[] = [];
  private readonly users: SimUser[];
  private groups = new Map<string, SimGroup>();
  private numberGroup = new Map<string, string>();
  private ext: Array<{ number: string; name: string | null }> = [{ number: "100", name: "Recepción" }];
  private sip: Map<string, string> = new Map();
  balanceValue = 0;
  /** Solo tras fijar un saldo se comprueba: por defecto los pedidos de prueba salen adelante. */
  private balanceEnforced = false;
  private externals = 0;
  constructor(private readonly clock: () => Date = () => new Date(), readonly directory: SimDirectory = new SimDirectory()) {
    this.users = directory.users;
  }

  private maybeFail(op: string) {
    if (this.scenario.failOnce.delete(op)) throw new ZadarmaError("unavailable", "Zadarma no está disponible ahora.");
  }
  private guard(distributor = false) {
    if (distributor && this.scenario.notDistributor) throw new ZadarmaError("not_distributor", "Estas claves no tienen acceso de distribuidor.");
  }

  private read() {
    if (this.scenario.rateLimited > 0) { this.scenario.rateLimited--; throw new ZadarmaError("rate_limit", "Zadarma limita las peticiones: inténtalo en un minuto."); }
    if (this.scenario.transientFailures > 0) { this.scenario.transientFailures--; throw new ZadarmaError("unavailable", "Zadarma no está disponible ahora."); }
  }
  private charge(amount: number) {
    if (!this.balanceEnforced) return;
    if (this.balanceValue < amount) throw new ZadarmaError("bad_request", "No hay saldo suficiente en la cuenta de Zadarma.", "No hay saldo suficiente en la cuenta de Zadarma.");
    this.balanceValue = Math.round((this.balanceValue - amount) * 100) / 100;
  }
  /** Prueba: saldo de la cuenta del cliente en Zadarma. A partir de aquí pedidos, SMS y llamadas lo exigen. */
  setBalance(n: number) { this.balanceValue = n; this.balanceEnforced = true; }
  /** Prueba: la empresa contrata un número español directamente en Zadarma; aparece en la lista al sincronizar. */
  contractExternally(e164?: string): string {
    const n = e164 ? toE164(e164) : `+349100009${String(10 + this.externals++).slice(-2)}`;
    if (!this.numbers.some((x) => x.e164 === n)) {
      this.numbers.push({ e164: n, status: "on", description: n.startsWith("+346") ? "Móvil España" : "Madrid (91)", monthlyFee: 2.5, currency: "EUR", stopDate: new Date(this.clock().getTime() + 30 * 864e5).toISOString().slice(0, 19).replace("T", " "), autorenew: true, receiveSms: false, sip: null });
    }
    return n;
  }
  /** Proveedor «con estas claves»: el simulado solo rechaza el secreto reservado para pruebas. */
  withCredentials(c: ProviderCredentials): ZadarmaApi {
    if (!c.userSecret.startsWith(SIM_BAD_SECRET)) return this;
    return Object.assign(Object.create(this) as SimulatedZadarmaClient, { balance: async (): Promise<never> => { throw new ZadarmaError("auth", "Zadarma ha rechazado las claves de la cuenta."); } });
  }
  async balance() { this.read(); return { balance: this.balanceValue, currency: "EUR" }; }
  async tariff(): Promise<TariffInfo | null> { this.read(); return { name: "Tarifa de prueba", monthlyFee: 0, currency: "EUR", activeUntil: null }; }
  /** Llamadas de ejemplo (de ayer) para cada número activo. */
  async statistics(from: Date, to: Date): Promise<CallStat[]> {
    this.read();
    const at = new Date(this.clock().getTime() - 864e5);
    if (at < from || at > to) return [];
    const startedAt = at.toISOString();
    return this.numbers.filter((n) => n.status === "on").flatMap((n): CallStat[] => [
      { id: `${n.e164}-1`, startedAt, direction: "in", seconds: 125, cost: 0, currency: "EUR", disposition: "answered", from: "+34600000001", to: n.e164 },
      { id: `${n.e164}-2`, startedAt, direction: "in", seconds: 0, cost: 0, currency: "EUR", disposition: "missed", from: "+34600000002", to: n.e164 },
      { id: `${n.e164}-3`, startedAt, direction: "out", seconds: 60, cost: 0.02, currency: "EUR", disposition: "answered", from: "100", to: "+34600000001" },
    ]);
  }
  /** Catálogo ficticio: nombres e importes inventados para el recorrido de prueba (no son tarifas del proveedor). */
  async tariffCatalog(currency: string): Promise<TariffCatalog> {
    this.read();
    return {
      currency,
      tariffs: [{ id: "sim-t1", name: "Plan de ejemplo A", monthlyFee: 0, days: 30 }, { id: "sim-t2", name: "Plan de ejemplo B", monthlyFee: 9, days: 30 }],
      packages: [{ id: "sim-p1", name: "Paquete de ejemplo", tariffs: [{ id: "sim-p1a", name: "Paquete de ejemplo · básico", monthlyFee: 5, annualFee: 50 }, { id: "sim-p1b", name: "Paquete de ejemplo · completo", monthlyFee: 15, annualFee: 150 }] }],
    };
  }
  async price(number: string) { return { prefix: "34", description: `España (${number})`, price: 0.02, currency: "EUR" }; }
  async countries() { return [{ iso: "ES", name: "España", code: "34" }, { iso: "PT", name: "Portugal", code: "351" }, { iso: "DE", name: "Alemania", code: "49" }]; }
  async destinations(country: string, directionId?: string) { this.read(); return [...DEST, ...DEST_FOREIGN].filter((d) => d.country === country && (!directionId || d.id === directionId)); }
  async availableNumbers(directionId: string, mask?: string): Promise<AvailableNumber[]> {
    this.read();
    if (this.scenario.noNumbering) return [];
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
    // Sin saldo suficiente el pedido queda reservado, pendiente de pago.
    const cost = (dest.setupFee ?? 0) + (dest.monthlyFee ?? 0);
    const unpaid = this.balanceEnforced && this.balanceValue < cost;
    if (!unpaid) this.charge(cost);
    const outcome = unpaid ? "reserved" : this.scenario.orderOutcome;
    const group = i.documentsGroupId ? this.groups.get(i.documentsGroupId) : undefined;
    if (i.documentsGroupId && !group) throw new ZadarmaError("bad_request", "Grupo de documentos desconocido.", "Wrong documents group");
    const needsDocs = dest.restrictions.upload.length > 0;
    // Con documentos exigidos: sin grupo o sin archivos hay que subirlos; con todo subido, Zadarma los revisa («checking»).
    const docsState = !needsDocs ? "on" : group && group.files.size >= dest.restrictions.upload.length ? (this.groupVerified(group) ? "on" : "checking") : "checking_upload";
    const status = outcome === "reserved" ? (needsDocs && docsState !== "on" ? "reserved_checking_upload" : "reserved_on") : outcome === "docs" ? "checking_upload" : docsState;
    if (group) this.numberGroup.set(toE164(raw), group.id);
    this.numbers.push({
      e164: toE164(raw), status, description: dest.name, monthlyFee: dest.monthlyFee, currency: dest.currency, stopDate: new Date(this.clock().getTime() + 30 * 864e5).toISOString().slice(0, 19).replace("T", " "),
      autorenew: false, receiveSms: dest.receiveSms && !!i.receiveSms, sip: null,
    });
    this.ledger.push({ op: "order", detail: { number: raw, direction: i.directionId } });
    if (t === "executed") throw new ZadarmaError("timeout", "Zadarma no respondió a tiempo.");
    return { e164: toE164(raw), reserved: status.startsWith("reserved"), activated: status === "on" };
  }
  async listNumbers() { this.read(); return this.numbers.map((n) => ({ ...n })); }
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
  async documentIssues(groupId: string) { return [...(this.groups.get(groupId)?.issues ?? [])]; }
  private groupVerified(g: SimGroup) { return g.files.size > 0 && Array.from(g.files.values()).every((f) => f.verified); }
  async documentGroupCreate(i: DocumentGroupInput) {
    const missing = (["email", "firstName", "lastName", "country", "city", "address", "zipCode", "street", "buildingNumber", "phone"] as const).find((k) => !String(i[k] ?? "").trim());
    if (missing) throw new ZadarmaError("bad_request", `Falta el dato obligatorio ${missing}.`, `${missing} is required`);
    const id = String(700 + this.groups.size + 1);
    this.groups.set(id, { id, input: { ...i }, files: new Map(), issues: [] });
    this.ledger.push({ op: "doc_group_create", detail: { id } });
    return { groupId: id };
  }
  async documentGroupUpdate(groupId: string, i: DocumentGroupInput) {
    const g = this.groups.get(groupId);
    if (!g) throw new ZadarmaError("bad_request", "Grupo de documentos desconocido.", "No such group");
    g.input = { ...i };
  }
  async documentUpload(groupId: string, documentType: string, file: UploadFile) {
    const g = this.groups.get(groupId);
    if (!g) throw new ZadarmaError("bad_request", "Grupo de documentos desconocido.", "No such group");
    if (!["certificate", "contract", "company_letter", "inn_ua", "passport", "phone_bill", "photo_with_doc", "photo_with_passport", "receipt", "driver_id_us_ca", "driver_id_other"].includes(documentType)) throw new ZadarmaError("bad_request", "Tipo de documento no válido.", "Wrong document type");
    g.files.set(documentType, { name: file.name, size: file.data.byteLength, verified: false });
    g.issues = g.issues.filter((x) => x.type !== documentType);
    // Con todos los documentos subidos, los números de este grupo que esperaban documentos pasan a revisión.
    for (const [e164, gid] of Array.from(this.numberGroup.entries())) {
      const n = this.numbers.find((x) => x.e164 === e164);
      const need = DEST.find((d) => (POOL[d.id] ?? []).includes(e164.replace(/\D/g, "")))?.restrictions.upload.length ?? 0;
      if (gid === groupId && n && n.status === "checking_upload" && g.files.size >= need) n.status = "checking";
    }
    this.ledger.push({ op: "doc_upload", detail: { groupId, documentType, bytes: file.data.byteLength } });
    return { docName: file.name };
  }
  async documentGroupValid(groupId: string, directionId: string): Promise<DocumentGroupValidity> {
    const g = this.groups.get(groupId);
    if (!g) throw new ZadarmaError("bad_request", "Grupo de documentos desconocido.", "No such group");
    const need = DEST.find((d) => d.id === directionId)?.restrictions.upload.length ?? 0;
    return { informationMatch: true, documentsUploaded: g.files.size >= need && g.files.size > 0, documentsVerified: this.groupVerified(g), addressMatch: !g.issues.some((x) => x.type === "address") };
  }
  async documentFiles(groupId: string) { return Array.from(this.groups.get(groupId)?.files.entries() ?? []).map(([type, f]) => ({ type, verified: f.verified, name: f.name })); }
  /** Prueba: Zadarma termina de revisar el grupo. Aprobado: los números de ese grupo pasan a activos. Rechazado: queda el motivo y vuelven a pedir documentos. */
  reviewGroup(groupId: string, verdict: "approve" | "reject", message = "The documents you have uploaded cannot be accepted because of low image quality.", type: string | null = "passport") {
    const g = this.groups.get(groupId);
    if (!g) return;
    for (const [e164, gid] of Array.from(this.numberGroup.entries())) {
      const n = this.numbers.find((x) => x.e164 === e164);
      if (gid !== groupId || !n) continue;
      n.status = verdict === "approve" ? "on" : "checking_upload";
    }
    if (verdict === "approve") { g.files.forEach((f) => { f.verified = true; }); g.issues = []; } else g.issues = [{ type, message }];
  }
  async listExtensions() { return this.ext.map((e) => e.number); }
  async extensionInfo(ext: string) { const e = this.ext.find((x) => x.number === ext); if (!e) throw new ZadarmaError("bad_request", "Extensión desconocida.", "Extensión desconocida."); return { number: e.number, name: e.name, callerId: null, recording: null }; }
  async createExtensions(start: number | "any", quantity: number) {
    this.maybeFail("createExtensions");
    this.ledger.push({ op: "extension", detail: { start, quantity } });
    const out: Array<{ number: string }> = [];
    let n = start === "any" ? 100 : start;
    while (out.length < quantity) { if (!this.ext.some((e) => e.number === String(n))) { this.ext.push({ number: String(n), name: null }); out.push({ number: String(n) }); } n++; }
    return out;
  }
  async setExtensionRecording() {}
  async setRedirection(i: RedirectionInput) { this.maybeFail("setRedirection"); this.ledger.push({ op: "redirection", detail: { ...i } }); }
  /** Centralita efectiva simulada: solo lo que haya creado la propia prueba (createIvr/createScenario). */
  readonly simMenus: Array<{ id: string; title: string | null; active: boolean | null }> = [];
  readonly simScenarios: Record<string, Array<{ id: string; title: string | null; pushButton: number | null; first: string[]; second: string[]; secondDelay: number | null; third: string[]; thirdDelay: number | null }>> = {};
  async editScenario(id: string, i: { title?: string; numbers: Array<{ number: string; delay: number; duration: number }> }) {
    this.maybeFail("editScenario");
    this.ledger.push({ op: "scenario_edit", detail: { id, numbers: i.numbers.map((n) => ({ ...n })) } });
    for (const list of Object.values(this.simScenarios)) {
      const s = list.find((x) => x.id === id);
      if (!s) continue;
      const by = [...i.numbers].sort((a, b) => a.delay - b.delay);
      s.first = by.filter((n) => n.delay === 0).map((n) => n.number);
      const later = by.filter((n) => n.delay > 0);
      s.second = later.map((n) => n.number);
      s.secondDelay = later.length ? later[0].delay : null;
    }
  }
  async ivrMenus() { return this.simMenus.map((m) => ({ ...m })); }
  async ivrScenarios(menuId: string) { return (this.simScenarios[menuId] ?? []).map((s) => ({ ...s })); }
  async createIvr() { this.maybeFail("createIvr"); this.ledger.push({ op: "ivr", detail: {} }); return { menuId: String(this.ledger.length) }; }
  async createScenario(menuId: string, pushButton: number, i: IvrScenarioInput) { this.maybeFail("createScenario"); this.ledger.push({ op: "scenario", detail: { menuId, pushButton, title: i.title } }); return { scenarioId: String(this.ledger.length) }; }
  async createExtLine(name: string) { this.ledger.push({ op: "ext_line", detail: { name } }); return { id: "1" }; }
  async callback(from: string, to: string) { this.charge(0.02); this.ledger.push({ op: "callback", detail: { from, to } }); return { time: Math.floor(this.clock().getTime() / 1000) }; }
  async recordingLink(pbxCallId: string) { return { links: [`https://api.zadarma.example/simulado/${pbxCallId}.mp3`], validUntil: null }; }
  private callHook = { url: "", notifications: {} as Record<string, boolean> };
  async callWebhookInfo() { return { url: this.callHook.url, notifications: { ...this.callHook.notifications } }; }
  async setCallWebhook(url: string, n: { start: boolean; internal: boolean; end: boolean; outStart: boolean; outEnd: boolean; answer: boolean }) { this.callHook = { url, notifications: { notify_start: n.start, notify_internal: n.internal, notify_end: n.end, notify_out_start: n.outStart, notify_out_end: n.outEnd, notify_answer: n.answer } }; this.ledger.push({ op: "call_webhook", detail: { url } }); }
  async setSmsWebhook() {}
  async listSipLogins() { return ["000000", ...this.ext.map((e) => `000000-${e.number}`)]; }
  private webrtc: { exists: boolean; domains: string[] } = { exists: false, domains: [] };
  async webrtcInfo() { return { exists: this.webrtc.exists, domains: [...this.webrtc.domains], shape: null, position: null }; }
  async webrtcCreate(domain: string) { this.webrtc = { exists: true, domains: [domain] }; this.ledger.push({ op: "webrtc_create", detail: { domain } }); }
  async webrtcAddDomain(domain: string) { if (!this.webrtc.domains.includes(domain)) this.webrtc.domains.push(domain); this.ledger.push({ op: "webrtc_domain", detail: { domain } }); }
  async webrtcKey() { return { key: "simulado-clave-webrtc" }; }
  // Simulado: solo los números con SMS (móviles) figuran como remitente.
  async smsSenders(phone: string) { const n = this.numbers.find((x) => x.e164 === toE164(phone)); return n && n.status === "on" && n.receiveSms ? [n.e164.replace("+", "")] : []; }
  async sendSms(numbers: string[], message: string, sender?: string): Promise<SmsSendResult> {
    const denied = numbers.filter((n) => this.scenario.smsDenied.has(n.replace(/\D/g, ""))).map((n) => ({ number: n.replace(/\D/g, ""), reason: "Destino no permitido (simulado)" }));
    const ok = numbers.length - denied.length;
    this.charge(ok * 0.06);
    meterSms("out", ok);
    this.ledger.push({ op: "sms", detail: { numbers, sender, length: message.length } });
    return { messages: ok, cost: ok * 0.06, currency: "EUR", denied };
  }
  async resellerInfo() { this.guard(true); return { balance: 100, currency: "EUR" }; }
  async resellerAccount(): Promise<ResellerAccount> { this.guard(true); return { balance: 100, credit: 0, currency: "EUR", resellerFee: 10, userFee: 0 }; }
  async resellerUsers(page: number): Promise<ResellerClientPage> {
    this.guard(true);
    const all = this.users.filter((u) => u.confirmed);
    const per = 50;
    const p = Math.max(1, Math.floor(page));
    return {
      total: all.length, totalPages: Math.ceil(all.length / per), page: p,
      clients: all.slice((p - 1) * per, p * per).map((u): ResellerClient => ({ id: u.id, email: u.email, firstName: null, lastName: null, organization: null, phone: null, createdAt: null, lastLoginAt: null, balance: u.balance, currency: u.currency, sipsCount: null, active: u.active, allowTopup: true, allowApi: u.allowApi })),
    };
  }
  async registerUser(i: RegisterInput): Promise<RegistrationResult> {
    this.guard(true);
    const t = this.scenario.nextRegistrationTimeout;
    this.scenario.nextRegistrationTimeout = null;
    if (t === "lost") throw new ZadarmaError("timeout", "Zadarma no respondió a tiempo.");
    const existing = this.users.find((u) => u.email === i.email);
    if (existing) throw new ZadarmaError("bad_request", "Ya existe una cuenta con este correo.", "Ya existe una cuenta con este correo.");
    const id = this.directory.newId();
    const mode = this.scenario.registration;
    this.users.push({ id, email: i.email, balance: 0, currency: "EUR", active: mode === "created", allowApi: true, code: mode === "code" ? SIM_CONFIRM_CODE : null, confirmed: mode === "created" });
    this.ledger.push({ op: "register", detail: { email: i.email, mode } });
    if (t === "executed") throw new ZadarmaError("timeout", "Zadarma no respondió a tiempo.");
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
