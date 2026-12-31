/**
 * Cliente ÚNICO de Zadarma. Los cuatro módulos (Voice, WhatsApp AI, Centralita y SMS) consumen esta interfaz; nadie más llama
 * a Zadarma. Devuelve formas normalizadas propias (no el JSON crudo) y lanza `ZadarmaError` con el tipo de fallo, para que
 * el servicio decida si repetir, comprobar el estado o avisar. Las rutas y los parámetros son los del OpenAPI oficial y de
 * la documentación (docs/zadarma/REFERENCIA_API.md); lo que no consta ahí no está aquí.
 *
 * Implementaciones: `HttpZadarmaClient` (real, firma en servidor) y `SimulatedZadarmaClient` (simulated.ts).
 */
import { createHash } from "node:crypto";
import type { ProviderGuard } from "./protection";
import { authorizationHeader, signRequest, type Params } from "./signing";
import { meterSms } from "./usageMeter";

export type ZadarmaErrorKind =
  | "auth" // 401: claves rechazadas
  | "rate_limit" // 429
  | "bad_request" // 400: mensaje del proveedor
  | "timeout" // la petición salió y no hubo respuesta: el resultado es INCIERTO
  | "unavailable" // 5xx o red caída antes de recibir nada
  | "not_distributor" // el método de distribuidor no está habilitado para estas claves
  | "no_credentials";

export class ZadarmaError extends Error {
  constructor(readonly kind: ZadarmaErrorKind, message: string, readonly providerMessage: string | null = null) {
    super(message);
    this.name = "ZadarmaError";
  }
  /** ¿Pudo ejecutarse la operación a pesar del fallo? Solo en `timeout`: antes de repetir una compra hay que consultar el estado. */
  get uncertain(): boolean {
    return this.kind === "timeout";
  }
}

export interface Destination {
  id: string;
  country: string;
  areaCode: string | null;
  name: string;
  setupFee: number | null;
  monthlyFee: number | null;
  currency: string;
  receiveSms: boolean;
  isToll: boolean;
  /** Documentos que hay que subir y datos que hay que indicar (texto literal del proveedor). */
  restrictions: { upload: string[]; specify: string[] };
}
export interface AvailableNumber {
  /** Identificador del proveedor para pedirlo (`number_id`). */
  id: string;
  directionId: string;
  e164: string;
}
export interface ProviderNumber {
  e164: string;
  /** Literal de Zadarma: on, parking, checking, checking_upload, reserved_on, reserved_checking, reserved_checking_upload. */
  status: string;
  description: string | null;
  monthlyFee: number | null;
  currency: string | null;
  stopDate: string | null;
  autorenew: boolean;
  receiveSms: boolean;
  sip: string | null;
}
export interface OrderResult {
  e164: string;
  reserved: boolean;
  activated: boolean;
}
export type RegistrationResult = { kind: "created"; userId: string } | { kind: "code" } | { kind: "link" };
/** Cuenta del socio (GET /v1/reseller/account/info/). Los porcentajes son los literales del proveedor: cómo se aplican NO está confirmado. */
export interface ResellerAccount {
  balance: number | null;
  credit: number | null;
  currency: string;
  resellerFee: number | null;
  userFee: number | null;
}
/** Cliente asociado tal como lo lista el proveedor (GET /v1/reseller/users/list/). */
export interface ResellerClient {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  organization: string | null;
  phone: string | null;
  createdAt: string | null;
  lastLoginAt: string | null;
  balance: number | null;
  currency: string | null;
  /** Número de SIP del cliente (no es numeración contratada). */
  sipsCount: number | null;
  active: boolean;
  allowTopup: boolean;
  allowApi: boolean;
}
export interface ResellerClientPage { total: number; totalPages: number; page: number; clients: ResellerClient[] }
export interface ProviderUser {
  id: string;
  email: string;
  balance: number | null;
  currency: string | null;
  active: boolean;
  allowApi: boolean;
}
export interface SmsSendResult {
  messages: number;
  cost: number | null;
  currency: string | null;
  /** Números que el proveedor rechazó en la propia petición. */
  denied: Array<{ number: string; reason: string }>;
}
export interface ProviderCredentials {
  userKey: string;
  userSecret: string;
}
export interface RegisterInput {
  email: string;
  firstName: string;
  lastName?: string;
  organization?: string;
  country: string;
  city?: string;
  address?: string;
  phone?: string;
  language?: string;
  currency?: string;
}
export interface OrderInput {
  numberId: string | null;
  directionId: string;
  documentsGroupId?: string;
  purpose?: string;
  receiveSms?: boolean;
  period?: "month" | "3month";
  autorenewPeriod?: "month" | "year";
}
export interface ExtensionInfo {
  number: string;
  name: string | null;
  callerId: string | null;
  recording: string | null;
}
/** Menú de voz de la centralita tal como lo informa el proveedor (solo lectura). */
export interface IvrMenuInfo { id: string; title: string | null; active: boolean | null }
/** Escenario de un menú: a qué extensiones suena en cada nivel y tras cuántos segundos (solo lectura). */
export interface IvrScenarioInfo {
  id: string; title: string | null; pushButton: number | null;
  first: string[]; second: string[]; secondDelay: number | null; third: string[]; thirdDelay: number | null;
}
export interface IvrScenarioInput {
  title: string;
  queueStrategy: "off" | "random" | "roundrobin" | "leastrecent" | "rrmemory" | "fewestcalls";
  members: Array<{ extension: string; delay: number; duration: number }>;
}
/** Datos del titular para el grupo de documentos (POST /v1/documents/groups/create/). Los obligatorios son los del OpenAPI oficial. */
export interface DocumentGroupInput {
  email: string;
  salutation: "MR" | "MS" | "COMPANY";
  firstName: string;
  lastName: string;
  country: string;
  city: string;
  address: string;
  zipCode: string;
  street: string;
  buildingNumber: string;
  phone: string;
  organization?: string;
  organizationRegNumber?: string;
  typeOfId?: "PASSPORT" | "DNI" | "NIE" | "RESIDENCE_PERMIT" | "NATIONAL_ID_CARD" | "BUSINESS_REGISTRATION";
  idNumber?: string;
  nationality?: string;
  /** Si se indica, Zadarma comprueba que los datos cumplen lo que exige ese destino. */
  directionId?: string;
}
export interface DocumentGroupValidity { informationMatch: boolean; documentsUploaded: boolean; documentsVerified: boolean; addressMatch: boolean }
export interface UploadFile { name: string; mime: string; data: Uint8Array }
export type RedirectionInput = { extension: string; status: "on" | "off"; type?: "phone" | "voicemail" | "menu" | "sip" | "sip_uri"; destination?: string; condition?: "always" | "noanswer" };

/** Tarifa de la cuenta (GET /v1/tariff/). */
/** Catálogo público de tarifas (lectura): planes sueltos y paquetes con varios planes. Los importes son los que informa el proveedor para la cuenta consultada. */
export interface TariffPlan { id: string; name: string; monthlyFee: number | null; days: number | null }
export interface TariffPackage { id: string; name: string; tariffs: Array<{ id: string; name: string; monthlyFee: number | null; annualFee: number | null }> }
export interface TariffCatalog { currency: string; tariffs: TariffPlan[]; packages: TariffPackage[] }
export interface TariffInfo { name: string; monthlyFee: number | null; currency: string; activeUntil: string | null }
export interface CallStat {
  id: string;
  startedAt: string;
  direction: "in" | "out" | "internal";
  seconds: number;
  cost: number;
  currency: string;
  disposition: "answered" | "missed" | "busy" | "failed";
  from: string;
  to: string;
}

/**
 * Llamadas del periodo. `billed` son los importes que informa el proveedor (estadísticas generales), aunque no se puedan casar
 * con una llamada concreta de la centralita; `unpriced`, cuántas filas llegan sin importe o sin moneda. Nunca se inventa una.
 */
export type CallStats = CallStat[] & { billed?: Array<{ currency: string; amount: number }>; unpriced?: number };

/** Operaciones que Elephant Connect usa de Zadarma. `asUser` solo lo usa el distribuidor para actuar en nombre de un cliente. */
export interface ZadarmaApi {
  // Cuenta y saldo
  balance(): Promise<{ balance: number; currency: string }>;
  price(number: string): Promise<{ prefix: string; description: string; price: number; currency: string }>;
  /** `null` si Zadarma no informa de ninguna tarifa. */
  tariff(): Promise<TariffInfo | null>;
  /** Llamadas del periodo (Zadarma recorta a un mes como máximo; hasta 1000 por consulta; 10 peticiones por minuto en la cuenta propia, configurable). */
  statistics(from: Date, to: Date): Promise<CallStats>;
  /** Catálogo de tarifas (solo lectura, GET /v1/info/lists/tariffs/). */
  tariffCatalog(currency: string): Promise<TariffCatalog>;
  // Numeración
  countries(): Promise<Array<{ iso: string; name: string; code: string }>>;
  destinations(country: string, directionId?: string): Promise<Destination[]>;
  availableNumbers(directionId: string, mask?: string): Promise<AvailableNumber[]>;
  orderNumber(i: OrderInput): Promise<OrderResult>;
  listNumbers(): Promise<ProviderNumber[]>;
  prolongNumber(number: string, months: number): Promise<{ stopDate: string | null }>;
  setAutorenew(number: string, on: boolean): Promise<void>;
  setReceiveSms(number: string, on: boolean, documentsGroupId?: string): Promise<void>;
  setNumberSip(number: string, sipIdOrUri: string): Promise<void>;
  documentIssues(groupId: string): Promise<Array<{ type: string | null; message: string }>>;
  // Documentación del titular (POST documents/groups/create, documents/upload, GET documents/groups/valid, documents/files)
  documentGroupCreate(i: DocumentGroupInput): Promise<{ groupId: string }>;
  documentGroupUpdate(groupId: string, i: DocumentGroupInput): Promise<void>;
  documentUpload(groupId: string, documentType: string, file: UploadFile): Promise<{ docName: string }>;
  documentGroupValid(groupId: string, directionId: string): Promise<DocumentGroupValidity>;
  documentFiles(groupId: string): Promise<Array<{ type: string; verified: boolean; name: string }>>;
  // Centralita
  listExtensions(): Promise<string[]>;
  extensionInfo(ext: string): Promise<ExtensionInfo>;
  createExtensions(start: number | "any", quantity: number): Promise<Array<{ number: string }>>;
  setExtensionRecording(ext: string, on: boolean, email?: string): Promise<void>;
  setRedirection(i: RedirectionInput): Promise<void>;
  /** Lecturas de la centralita efectiva (GET /v1/pbx/ivr/ y /v1/pbx/ivr/scenario/). No modifican nada. */
  ivrMenus(): Promise<IvrMenuInfo[]>;
  ivrScenarios(menuId: string): Promise<IvrScenarioInfo[]>;
  /** Edita un escenario existente (PUT /v1/pbx/ivr/scenario/edit/, cuerpo JSON). CERRADA con dinero/cuentas reales: la firma del cuerpo JSON no está confirmada. */
  editScenario(id: string, i: { title?: string; queueStrategy?: IvrScenarioInput["queueStrategy"]; numbers: Array<{ number: string; delay: number; duration: number }> }): Promise<void>;
  createIvr(): Promise<{ menuId: string }>;
  createScenario(menuId: string, pushButton: number, i: IvrScenarioInput, didNumbers?: string[]): Promise<{ scenarioId: string }>;
  createExtLine(name: string, server: { host: string; port?: number; login: string; secret: string }): Promise<{ id: string }>;
  // Llamadas
  callback(from: string, to: string, sip?: string): Promise<{ time: number | null }>;
  recordingLink(pbxCallId: string): Promise<{ links: string[]; validUntil: string | null }>;
  callWebhookInfo(): Promise<{ url: string; notifications: Record<string, boolean> }>;
  setCallWebhook(url: string, notify: { start: boolean; internal: boolean; end: boolean; outStart: boolean; outEnd: boolean; answer: boolean }): Promise<void>;
  setSmsWebhook(url: string): Promise<void>;
  webrtcKey(sipOrExtension: string): Promise<{ key: string }>;
  /** Integración del widget WebRTC: existe o no y dominios autorizados (solo lectura). */
  webrtcInfo(): Promise<{ exists: boolean; domains: string[]; shape: string | null; position: string | null }>;
  webrtcCreate(domain: string): Promise<void>;
  webrtcAddDomain(domain: string): Promise<void>;
  /** Logins SIP de la cuenta (solo lectura): las extensiones de la centralita figuran como «<cuenta>-<extensión>». */
  listSipLogins(): Promise<string[]>;
  // SMS
  smsSenders(phone: string): Promise<string[]>;
  sendSms(numbers: string[], message: string, sender?: string): Promise<SmsSendResult>;
  // Distribuidor
  resellerInfo(): Promise<{ balance: number; currency: string }>;
  /** Cuenta del socio completa (saldo, crédito y porcentajes). Solo lectura. */
  resellerAccount(): Promise<ResellerAccount>;
  /** Clientes asociados, 50 por página (la primera es la 1). Solo lectura. */
  resellerUsers(page: number): Promise<ResellerClientPage>;
  registerUser(i: RegisterInput): Promise<RegistrationResult>;
  confirmRegistration(email: string, code: string): Promise<{ userId: string }>;
  findUser(by: { id?: string; email?: string }): Promise<ProviderUser | null>;
  topupUser(userId: string, amount: number, currency: string): Promise<void>;
  userApiKeys(userId: string): Promise<ProviderCredentials | null>;
  addContactPhone(userId: string, number: string): Promise<{ id: string; proved: boolean }>;
  proveContactPhone(userId: string, number: string, by: "sms" | "callback"): Promise<void>;
  confirmContactPhone(userId: string, number: string, code: string): Promise<void>;
}

// ── Cliente HTTP real ───────────────────────────────────────────────────────────

export type ZadarmaFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export interface HttpClientOptions {
  credentials: ProviderCredentials;
  /** Cuenta de un cliente en nombre del cual actúa el distribuidor (`user_id`). */
  asUser?: string;
  baseUrl?: string;
  fetch?: ZadarmaFetch;
  timeoutMs?: number;
  /** Límites, agrupación de lecturas y reintentos (protection.ts). */
  guard?: ProviderGuard;
}
export const ZADARMA_BASE_URL = "https://api.zadarma.com";
export const ZADARMA_TIMEOUT_MS = 15_000;

const asNum = (v: unknown): number | null => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const asBool = (v: unknown) => v === true || v === "true" || v === "on" || v === 1 || v === "1";
const digits = (s: string) => s.replace(/\D/g, "");
export const toE164 = (s: string) => `+${digits(s)}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
/** Formato de las estadísticas. La zona horaria de la cuenta NO está confirmada: se envía y se lee como UTC, al minuto. */
export const statsDate = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")}:00`;
export function dispositionOf(v: unknown): CallStat["disposition"] {
  const s = String(v ?? "").toLowerCase();
  return s === "answered" ? "answered" : s === "busy" ? "busy" : s === "cancel" || s === "no answer" ? "missed" : "failed";
}
/** Las estadísticas no traen el sentido de la llamada: se deduce (una extensión o SIP tiene como mucho 6 cifras). NO CONFIRMADO. */
export function directionOf(from: string, to: string): CallStat["direction"] {
  const short = (s: string) => digits(s).length > 0 && digits(s).length <= 6;
  return short(from) ? (short(to) ? "internal" : "out") : "in";
}

const groupParams = (i: DocumentGroupInput): Params => ({
  email: i.email, salutation: i.salutation, first_name: i.firstName, last_name: i.lastName, country: i.country, city: i.city, address: i.address, zip_code: i.zipCode, street: i.street,
  building_number: i.buildingNumber, phone: digits(i.phone), organization: i.organization, organization_reg_number: i.organizationRegNumber, type_of_id: i.typeOfId, id_number: i.idNumber, nationality: i.nationality, direction_id: i.directionId,
});

export class HttpZadarmaClient implements ZadarmaApi {
  private readonly base: string;
  private readonly doFetch: ZadarmaFetch;
  private readonly timeout: number;
  constructor(private readonly o: HttpClientOptions) {
    this.base = (o.baseUrl ?? ZADARMA_BASE_URL).replace(/\/+$/, "");
    this.doFetch = o.fetch ?? ((url, init) => globalThis.fetch(url, init as RequestInit) as unknown as ReturnType<ZadarmaFetch>);
    this.timeout = o.timeoutMs ?? ZADARMA_TIMEOUT_MS;
  }

  /** Petición firmada. Las claves no se registran ni se devuelven; el cuerpo del error del proveedor sí se conserva (sin datos de la firma). */
  async call<T = any>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, params: Params = {}, opts: { user?: boolean; file?: UploadFile & { field: string } } = {}): Promise<T> {
    const guard = this.o.guard;
    if (!guard) return this.send<T>(method, path, params, opts);
    const { userKey, userSecret } = this.o.credentials;
    const user = opts.user !== false && this.o.asUser ? this.o.asUser : "";
    return guard.run({ account: sha(userKey), scope: `${sha(userSecret)}:${user}`, method, path, params }, () => this.send<T>(method, path, params, opts));
  }

  private async send<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, params: Params, opts: { user?: boolean; file?: UploadFile & { field: string } }): Promise<T> {
    const { userKey, userSecret } = this.o.credentials;
    if (!userKey || !userSecret) throw new ZadarmaError("no_credentials", "Falta la cuenta de telefonía de la empresa.");
    const all: Params = { ...params, ...(opts.user !== false && this.o.asUser ? { user_id: this.o.asUser } : {}) };
    const { query, sign } = signRequest(path, all, userSecret);
    const headers: Record<string, string> = { Authorization: authorizationHeader(userKey, sign) };
    let url = `${this.base}${path}`;
    let body: string | FormData | undefined;
    if (method === "GET" || method === "DELETE") {
      if (query) url += `?${query}`;
    } else if (opts.file) {
      // Subida de un archivo: multipart. El archivo NO entra en la firma (solo los demás parámetros, ver REFERENCIA_API.md).
      const form = new FormData();
      for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== null) form.append(k, String(typeof v === "boolean" ? (v ? 1 : 0) : v));
      form.append(opts.file.field, new Blob([opts.file.data as BlobPart], { type: opts.file.mime }), opts.file.name);
      body = form;
    } else {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = query;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeout);
    let res: Awaited<ReturnType<ZadarmaFetch>>;
    try {
      res = await this.doFetch(url, { method, headers, body, signal: ctl.signal });
    } catch (e) {
      // Abortada = salió y no hubo respuesta (incierto). Cualquier otro fallo de red ocurrió antes de recibir nada.
      if ((e as { name?: string })?.name === "AbortError") throw new ZadarmaError("timeout", "Zadarma no respondió a tiempo.");
      throw new ZadarmaError("unavailable", "No se pudo contactar con Zadarma.");
    } finally {
      clearTimeout(timer);
    }
    let json: any = null;
    try {
      json = JSON.parse(await res.text());
    } catch {
      /* respuesta no JSON */
    }
    const providerMessage = typeof json?.message === "string" ? json.message.slice(0, 300) : null;
    if (res.status === 401) throw new ZadarmaError("auth", "Zadarma ha rechazado las claves de la cuenta.", providerMessage);
    if (res.status === 429) throw new ZadarmaError("rate_limit", "Zadarma limita las peticiones: inténtalo en un minuto.", providerMessage);
    if (res.status >= 500) throw new ZadarmaError("unavailable", "Zadarma no está disponible ahora.", providerMessage);
    if (res.status >= 400 || json?.status === "error") {
      if (/reseller|dealer|distribut/i.test(providerMessage ?? "") && /access|allowed|status|forbidden|only/i.test(providerMessage ?? "")) throw new ZadarmaError("not_distributor", "Estas claves no tienen acceso de distribuidor.", providerMessage);
      throw new ZadarmaError("bad_request", providerMessage ?? "Zadarma ha rechazado la petición.", providerMessage);
    }
    if (!json) throw new ZadarmaError("unavailable", "Respuesta de Zadarma no válida.");
    return json as T;
  }

  async balance() {
    const r = await this.call("GET", "/v1/info/balance/");
    return { balance: Number(r.balance), currency: String(r.currency ?? "") };
  }
  async price(number: string) {
    const r = (await this.call("GET", "/v1/info/price/", { number: digits(number) })).info;
    return { prefix: String(r.prefix), description: String(r.description), price: Number(r.price), currency: String(r.currency) };
  }
  async tariff(): Promise<TariffInfo | null> {
    const t = (await this.call("GET", "/v1/tariff/")).info;
    if (!t?.tariff_name) return null;
    // `cost` es la cuota que informa Zadarma (periodicidad NO CONFIRMADA); no hay fecha de fin documentada.
    return { name: String(t.tariff_name), monthlyFee: asNum(t.cost), currency: String(t.currency ?? "USD"), activeUntil: null };
  }
  async tariffCatalog(currency: string): Promise<TariffCatalog> {
    const r = await this.call("GET", "/v1/info/lists/tariffs/", { currency });
    return {
      currency: String(r.currency ?? currency),
      tariffs: (r.tariffs ?? []).map((t: any): TariffPlan => ({ id: String(t.tariff_id), name: String(t.name ?? ""), monthlyFee: asNum(t.cost), days: asNum(t.days) })),
      packages: (r.package_tariffs ?? []).map((p: any): TariffPackage => ({ id: String(p.id), name: String(p.name ?? ""), tariffs: (p.tariffs ?? []).map((t: any) => ({ id: String(t.tariff_id), name: String(t.name ?? ""), monthlyFee: asNum(t.cost), annualFee: asNum(t.cost_annual) })) })),
    };
  }
  async statistics(from: Date, to: Date): Promise<CallStats> {
    const range = { start: statsDate(from), end: statsDate(to), limit: 1000 };
    // Dos peticiones de las tres por minuto: la centralita da las llamadas; las estadísticas generales, el coste.
    const general: any[] = (await this.call("GET", "/v1/statistics/", range)).stats ?? [];
    const pbx: any[] = (await this.call("GET", "/v1/statistics/pbx/", { ...range, version: 2 })).stats ?? [];
    const iso = (v: unknown) => {
      const d = new Date(`${String(v ?? "").replace(" ", "T")}Z`);
      return Number.isNaN(d.getTime()) ? String(v ?? "") : d.toISOString();
    };
    const row = (id: unknown, start: unknown, src: unknown, dst: unknown, secs: unknown, disposition: unknown, cost: unknown, currency: unknown): CallStat => ({
      id: String(id ?? ""), startedAt: iso(start), direction: directionOf(String(src ?? ""), String(dst ?? "")), seconds: asNum(secs) ?? 0,
      cost: asNum(cost) ?? 0, currency: currency == null ? "" : String(currency), disposition: dispositionOf(disposition), from: String(src ?? ""), to: String(dst ?? ""),
    });
    const totals = new Map<string, number>();
    let unpriced = 0;
    for (const g of general) {
      const amount = asNum(g.billcost ?? g.cost);
      const currency = String(g.currency ?? "");
      if (amount === null || !currency) unpriced += 1;
      else totals.set(currency, (totals.get(currency) ?? 0) + amount);
    }
    // No enumerables: la lista sigue siendo la lista de llamadas; los totales la acompañan.
    const withTotals = (rows: CallStat[]): CallStats => Object.defineProperties(rows, {
      billed: { value: Array.from(totals.entries()).map(([currency, amount]) => ({ currency, amount: Math.round(amount * 10000) / 10000 })) },
      unpriced: { value: general.length ? unpriced : rows.length },
    });
    // Sin centralita no hay filas de PBX: se usan las generales (su campo de coste final es `billcost`).
    if (!pbx.length) return withTotals(general.map((g) => row(g.id, g.callstart, g.from ?? g.sip, g.to, g.billseconds, g.disposition, g.billcost ?? g.cost, g.currency)));
    // No hay identificador común documentado: se casan por hora de inicio y destino. Sin pareja, coste 0 (no informado).
    const key = (start: unknown, dst: unknown) => `${String(start ?? "")}|${digits(String(dst ?? ""))}`;
    const costs = new Map(general.map((g) => [key(g.callstart, g.to), g]));
    return withTotals(pbx.map((p) => {
      const g = costs.get(key(p.callstart, p.destination));
      return row(p.call_id ?? p.pbx_call_id, p.callstart, p.clid || p.sip, p.destination, p.seconds, p.disposition, g?.billcost ?? g?.cost, g?.currency);
    }));
  }
  async countries() {
    const r = await this.call("GET", "/v1/direct_numbers/countries/");
    return (r.info ?? []).map((c: any) => ({ iso: String(c.countryCodeIso), name: String(c.name), code: String(c.countryCode) }));
  }
  async destinations(country: string, directionId?: string) {
    const r = await this.call("GET", "/v1/direct_numbers/country/", { country, direction_id: directionId });
    return (r.info ?? []).map((d: any): Destination => ({
      id: String(d.id), country, areaCode: d.areaCode == null ? null : String(d.areaCode), name: String(d.name), setupFee: asNum(d.connect_fee), monthlyFee: asNum(d.monthly_fee), currency: String(d.currency ?? "USD"),
      receiveSms: asBool(d.receive_sms), isToll: asBool(d.is_toll), restrictions: { upload: [...(d.restrictions?.upload ?? [])].map(String), specify: [...(d.restrictions?.specify ?? [])].map(String) },
    }));
  }
  async availableNumbers(directionId: string, mask?: string) {
    const r = await this.call("GET", `/v1/direct_numbers/available/${encodeURIComponent(directionId)}/`, { mask });
    return (r.numbers ?? []).map((n: any): AvailableNumber => ({ id: String(n.id), directionId: String(n.direction_id), e164: toE164(String(n.number)) }));
  }
  async orderNumber(i: OrderInput) {
    const r = await this.call("POST", "/v1/direct_numbers/order/", {
      number_id: i.numberId ?? undefined, direction_id: i.directionId, documents_group_id: i.documentsGroupId, purpose: i.purpose, receive_sms: i.receiveSms ? 1 : undefined, period: i.period, autorenew_period: i.autorenewPeriod,
    });
    return { e164: toE164(String(r.number)), reserved: asBool(r.is_reserved), activated: asBool(r.is_activated) };
  }
  async listNumbers() {
    const r = await this.call("GET", "/v1/direct_numbers/");
    return (r.info ?? []).map((n: any): ProviderNumber => ({
      e164: toE164(String(n.number)), status: String(n.status), description: n.description == null ? null : String(n.description), monthlyFee: asNum(n.monthly_fee), currency: n.currency == null ? null : String(n.currency),
      stopDate: n.stop_date == null ? null : String(n.stop_date), autorenew: asBool(n.autorenew), receiveSms: asBool(n.receive_sms), sip: n.sip == null ? null : String(n.sip),
    }));
  }
  async prolongNumber(number: string, months: number) {
    const r = await this.call("POST", "/v1/direct_numbers/prolong/", { number: digits(number), months });
    return { stopDate: r.stop_date ?? null };
  }
  async setAutorenew(number: string, on: boolean) { await this.call("PUT", "/v1/direct_numbers/autoprolongation/", { number: digits(number), value: on ? "on" : "off" }); }
  async setReceiveSms(number: string, on: boolean, documentsGroupId?: string) { await this.call("PUT", "/v1/direct_numbers/receive_sms/", { number: digits(number), value: on ? "on" : "off", documents_group_id: documentsGroupId }); }
  async setNumberSip(number: string, sipIdOrUri: string) { await this.call("PUT", "/v1/direct_numbers/set_sip_id/", { number: digits(number), sip_id: sipIdOrUri }); }
  async documentIssues(groupId: string) {
    const r = await this.call("GET", "/v1/direct_numbers/checking-wrongs/", { group_id: groupId });
    const out: Array<{ type: string | null; message: string }> = [];
    if (r.info?.wrong_document) out.push({ type: r.info.wrong_document.document_type ?? null, message: String(r.info.wrong_document.message ?? "") });
    if (r.info?.wrong_address) out.push({ type: "address", message: String(r.info.wrong_address.message ?? "") });
    return out;
  }
  async documentGroupCreate(i: DocumentGroupInput) {
    const r = await this.call("POST", "/v1/documents/groups/create/", groupParams(i));
    return { groupId: String(r.group?.id ?? r.id ?? "") };
  }
  async documentGroupUpdate(groupId: string, i: DocumentGroupInput) { await this.call("PUT", `/v1/documents/groups/update/${encodeURIComponent(groupId)}/`, groupParams(i)); }
  async documentUpload(groupId: string, documentType: string, file: UploadFile) {
    const r = await this.call("POST", "/v1/documents/upload/", { group_id: groupId, document_type: documentType }, { file: { ...file, field: "file" } });
    return { docName: String(r.doc_name ?? file.name) };
  }
  async documentGroupValid(groupId: string, directionId: string) {
    const r = await this.call("GET", `/v1/documents/groups/valid/${encodeURIComponent(groupId)}/`, { direction_id: directionId });
    return { informationMatch: asBool(r.is_information_match), documentsUploaded: asBool(r.is_documents_uploaded), documentsVerified: asBool(r.is_documents_verified), addressMatch: asBool(r.is_address_match) };
  }
  async documentFiles(groupId: string) {
    const r = await this.call("GET", "/v1/documents/files", { group_id: groupId });
    return (r.documents ?? []).map((d: any) => ({ type: String(d.type), verified: asBool(d.is_verified), name: String(d.name ?? "") }));
  }
  async listExtensions() { return ((await this.call("GET", "/v1/pbx/internal/")).numbers ?? []).map(String); }
  async extensionInfo(ext: string): Promise<ExtensionInfo> {
    const r = await this.call("GET", `/v1/pbx/internal/${encodeURIComponent(ext)}/info/`);
    return { number: String(r.number), name: r.name ?? null, callerId: r.caller_id ?? null, recording: r.record_store === false || r.record_store === "false" ? null : (r.record_store ?? null) };
  }
  async createExtensions(start: number | "any", quantity: number) {
    const r = await this.call("POST", "/v1/pbx/internal/create/", { start_number: start, quantity });
    return (r.numbers ?? []).map((n: any) => ({ number: String(n.number) }));
  }
  async setExtensionRecording(ext: string, on: boolean, email?: string) { await this.call("PUT", "/v1/pbx/internal/recording/", { id: ext, status: on ? "on" : "off", email }); }
  async setRedirection(i: RedirectionInput) { await this.call("POST", "/v1/pbx/redirection/", { pbx_number: i.extension, status: i.status, type: i.type, destination: i.destination, condition: i.condition }); }
  async ivrMenus(): Promise<IvrMenuInfo[]> {
    const r = await this.call("GET", "/v1/pbx/ivr/");
    return (Array.isArray(r.ivrs) ? r.ivrs : []).map((m: any) => ({ id: String(m.menu_id ?? m.id ?? ""), title: m.title ?? null, active: m.status === undefined ? null : m.status === true || m.status === "true" || m.status === "on" || m.status === 1 }));
  }
  async ivrScenarios(menuId: string): Promise<IvrScenarioInfo[]> {
    const r = await this.call("GET", "/v1/pbx/ivr/scenario/", { menu_id: menuId });
    const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(typeof x === "object" && x ? (x as any).number ?? (x as any).extension ?? "" : x)).filter(Boolean) : []);
    return (Array.isArray(r.scenarios) ? r.scenarios : []).map((s: any) => ({
      id: String(s.id ?? ""), title: s.title ?? null, pushButton: asNum(s.push_button),
      first: list(s.first_sips), second: list(s.second_sips), secondDelay: asNum(s.second_sips_delay), third: list(s.third_sips), thirdDelay: asNum(s.third_sips_delay),
    }));
  }
  async editScenario(id: string, i: { title?: string; queueStrategy?: IvrScenarioInput["queueStrategy"]; numbers: Array<{ number: string; delay: number; duration: number }> }) {
    await this.call("PUT", "/v1/pbx/ivr/scenario/edit/", { id, title: i.title, queue_strategy: i.queueStrategy, numbers: JSON.stringify(i.numbers) }); // editar con cuerpo JSON NO está verificado (routingWrite=unverified): en producción esta operación está bloqueada
  }
  async createIvr() { return { menuId: String((await this.call("POST", "/v1/pbx/ivr/create/")).menu_id) }; }
  async createScenario(menuId: string, pushButton: number, i: IvrScenarioInput, didNumbers?: string[]) {
    // La creación admite extensiones separadas por espacio; la estrategia de cola y los retardos se fijan en la edición (cuerpo JSON,
    // cuya firma NO está confirmada: ver docs/zadarma/REFERENCIA_API.md). Por eso aquí solo se crea el escenario con sus extensiones.
    const r = await this.call("POST", "/v1/pbx/ivr/scenario/create/", { menu_id: menuId, push_button: pushButton, title: i.title, extension: i.members.map((m) => m.extension).join(" "), trigger_to_did_numbers: didNumbers?.map(digits).join(" ") });
    return { scenarioId: String(r.scenario_id) };
  }
  async createExtLine(name: string, s: { host: string; port?: number; login: string; secret: string }) {
    const r = await this.call("POST", "/pbx/ext_lines/create/", { name, connection_type: "server", server: s.host, port: s.port, login: s.login, secret: s.secret });
    return { id: String(r.id ?? "") };
  }
  async callback(from: string, to: string, sip?: string) {
    const r = await this.call("GET", "/v1/request/callback/", { from: digits(from), to: digits(to), sip });
    return { time: asNum(r.time) };
  }
  async recordingLink(pbxCallId: string) {
    const r = await this.call("GET", "/v1/pbx/record/request/", { pbx_call_id: pbxCallId });
    return { links: r.links ?? (r.link ? [r.link] : []), validUntil: r.lifetime_till ?? null };
  }
  async callWebhookInfo() {
    const r = await this.call("GET", "/v1/pbx/callinfo/");
    const n = (r.notifications ?? {}) as Record<string, unknown>;
    return { url: String(r.url ?? "").trim(), notifications: Object.fromEntries(Object.entries(n).map(([k, v]) => [k, asBool(v)])) };
  }
  async setCallWebhook(url: string, n: Parameters<ZadarmaApi["setCallWebhook"]>[1]) {
    await this.call("POST", "/v1/pbx/callinfo/url/", { url });
    await this.call("POST", "/v1/pbx/callinfo/notifications/", { notify_start: n.start, notify_internal: n.internal, notify_end: n.end, notify_out_start: n.outStart, notify_out_end: n.outEnd, notify_answer: n.answer });
  }
  async setSmsWebhook(url: string) {
    await this.call("POST", "/v1/pbx/webhooks/url/", { url });
    await this.call("POST", "/v1/pbx/webhooks/hooks/", { sms: true });
  }
  async listSipLogins() { return ((await this.call("GET", "/v1/sip/")).sips ?? []).map((x: { id?: unknown }) => String(x.id ?? "")).filter(Boolean); }
  async webrtcInfo() {
    const r = await this.call("GET", "/v1/webrtc/");
    return { exists: asBool(r.is_exists), domains: Array.isArray(r.domains) ? r.domains.map(String) : [], shape: r.settings?.shape ? String(r.settings.shape) : null, position: r.settings?.position ? String(r.settings.position) : null };
  }
  async webrtcCreate(domain: string) { await this.call("POST", "/v1/webrtc/create/", { domain }); }
  async webrtcAddDomain(domain: string) { await this.call("POST", "/v1/webrtc/domain/", { domain }); }
  async webrtcKey(sip: string) { return { key: String((await this.call("GET", "/v1/webrtc/get_key/", { sip })).key) }; }
  async smsSenders(phone: string) { return ((await this.call("GET", "/v1/sms/senderid/", { phones: digits(phone) })).senders ?? []).map(String); }
  async sendSms(numbers: string[], message: string, sender?: string): Promise<SmsSendResult> {
    const r = await this.call("POST", "/v1/sms/send/", { number: numbers.map(digits).join(","), message, sender });
    meterSms("out", Number(r.messages ?? 0));
    return { messages: Number(r.messages ?? 0), cost: asNum(r.cost), currency: r.currency ?? null, denied: (r.denied_numbers ?? []).map((d: any) => ({ number: String(d.number), reason: String(d.message ?? "") })) };
  }
  async resellerInfo() { const r = await this.call("GET", "/v1/reseller/account/info/", {}, { user: false }); return { balance: Number(r.balance), currency: String(r.currency) }; }
  async resellerAccount(): Promise<ResellerAccount> {
    const r = await this.call("GET", "/v1/reseller/account/info/", {}, { user: false });
    return { balance: asNum(r.balance), credit: asNum(r.credit), currency: String(r.currency ?? ""), resellerFee: asNum(r.reseller_fee), userFee: asNum(r.user_fee) };
  }
  async resellerUsers(page: number): Promise<ResellerClientPage> {
    const r = await this.call("GET", "/v1/reseller/users/list/", { page: Math.max(1, Math.floor(page)) }, { user: false });
    const text = (v: unknown) => (v == null || v === "" ? null : String(v));
    return {
      total: asNum(r.total) ?? 0, totalPages: asNum(r.total_pages) ?? 0, page: asNum(r.page) ?? page,
      clients: (r.users ?? []).map((u: any): ResellerClient => ({
        id: String(u.id), email: String(u.email ?? ""), firstName: text(u.first_name), lastName: text(u.last_name), organization: text(u.organization), phone: text(u.phone),
        createdAt: text(u.created), lastLoginAt: text(u.last_login), balance: asNum(u.balance), currency: text(u.currency), sipsCount: asNum(u.sips_count),
        active: asBool(u.is_active), allowTopup: asBool(u.allow_topup), allowApi: asBool(u.allow_api_requests),
      })),
    };
  }
  async registerUser(i: RegisterInput): Promise<RegistrationResult> {
    const r =await this.call("POST", "/v1/reseller/users/registration/new/", { email: i.email, first_name: i.firstName, last_name: i.lastName, organization: i.organization, country: i.country, city: i.city, address: i.address, phone: i.phone, language: i.language, currency: i.currency }, { user: false });
    if (r.user_id != null) return { kind: "created", userId: String(r.user_id) };
    // Tres formas de respuesta documentadas: sin id (se confirma por enlace del correo o con un código); se distingue por el texto del proveedor.
    return /code/i.test(String(r.message ?? "")) ? { kind: "code" } : { kind: "link" };
  }
  async confirmRegistration(email: string, code: string) { return { userId: String((await this.call("POST", "/v1/reseller/users/registration/confirm/", { email, code }, { user: false })).user_id) }; }
  async findUser(by: { id?: string; email?: string }) {
    try {
      const u = (await this.call("GET", "/v1/reseller/users/find/", { id: by.id, email: by.email }, { user: false })).user;
      return { id: String(u.id), email: String(u.email), balance: asNum(u.balance), currency: u.currency ?? null, active: asBool(u.is_active), allowApi: asBool(u.allow_api_requests) };
    } catch (e) {
      if (e instanceof ZadarmaError && e.kind === "bad_request") return null;
      throw e;
    }
  }
  async topupUser(userId: string, amount: number, currency: string) { await this.call("POST", "/v1/reseller/users/topup/", { user_id: userId, amount, currency }, { user: false }); }
  async userApiKeys(userId: string) {
    const r = await this.call("GET", "/v1/reseller/users/api_key/", { user_id: userId }, { user: false });
    return !r.key || r.key === "hidden" || !r.secret || r.secret === "hidden" ? null : { userKey: String(r.key), userSecret: String(r.secret) };
  }
  async addContactPhone(userId: string, number: string) { const r = await this.call("POST", "/v1/reseller/users/phones/add/", { user_id: userId, number: digits(number) }, { user: false }); return { id: String(r.id), proved: asBool(r.is_proved) }; }
  async proveContactPhone(userId: string, number: string, by: "sms" | "callback") { await this.call("POST", `/v1/reseller/users/phones/prove_by_${by === "sms" ? "sms" : "callback"}`, { user_id: userId, number: digits(number) }, { user: false }); }
  async confirmContactPhone(userId: string, number: string, code: string) { await this.call("POST", "/v1/reseller/users/phones/confirm", { user_id: userId, number: digits(number), code }, { user: false }); }
}
