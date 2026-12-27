/**
 * Protección del proveedor, por cuenta de Zadarma:
 *  - límites de la cuenta (por defecto los de la cuenta propia: 100 peticiones/min y 10/min en estadísticas; configurables con
 *    ZADARMA_RATE_PER_MINUTE y ZADARMA_STATS_PER_MINUTE). Si se superan, no se envía nada;
 *  - las lecturas idénticas simultáneas se hacen una sola vez, y los catálogos y estadísticas se guardan un rato;
 *  - reintentos acotados con espera SOLO en lecturas sin efectos. Pedidos, recargas, SMS, llamadas y cualquier escritura se
 *    envían una única vez.
 *
 * El estado es del proceso: con varias réplicas cada una cuenta por su lado (Zadarma sigue devolviendo 429 si se pasa).
 */
import { ZadarmaError, type ZadarmaApi } from "./client";
import { paramsString, type Params } from "./signing";
import { meterProviderAttempt, meterRetry } from "./usageMeter";

export interface ProviderLimits { perMinute: number; statisticsPerMinute: number }
/** Valores confirmados en el panel de la cuenta propia (15/12/2026). Otra cuenta o tarifa puede tener otros: se ajustan por entorno. */
export const DEFAULT_PROVIDER_LIMITS: ProviderLimits = { perMinute: 100, statisticsPerMinute: 10 };

/** Límites de la cuenta desde el entorno; un valor no válido (no entero entre 1 y 10000) se ignora y manda el predeterminado. */
export function providerLimitsFromEnv(env: Record<string, string | undefined> = process.env): ProviderLimits {
  const read = (v: string | undefined, fallback: number) => {
    const n = Number(v);
    return v !== undefined && v.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : fallback;
  };
  return {
    perMinute: read(env.ZADARMA_RATE_PER_MINUTE, DEFAULT_PROVIDER_LIMITS.perMinute),
    statisticsPerMinute: read(env.ZADARMA_STATS_PER_MINUTE, DEFAULT_PROVIDER_LIMITS.statisticsPerMinute),
  };
}

export interface GuardedRequest {
  /** Cuenta a la que se aplica el límite (nunca la clave en claro). */
  account: string;
  /** Ámbito de la caché; distinto si cambia el secreto, para que unas claves nuevas no reciban la respuesta de las viejas. */
  scope?: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  params?: Params;
}

/** GET que sí tienen efecto fuera (hacen una llamada): no se agrupan ni se repiten. */
const NOT_SAFE = new Set(["/v1/request/callback/", "/v1/request/checknumber/"]);
const TTL_MS: Array<[string, number]> = [
  ["/v1/direct_numbers/countries/", 3_600_000],
  ["/v1/direct_numbers/country/", 300_000],
  ["/v1/info/price/", 300_000],
  ["/v1/tariff/", 60_000],
  ["/v1/info/lists/tariffs/", 3_600_000],
  ["/v1/statistics/", 60_000],
];
const STATUS: Partial<Record<ZadarmaError["kind"], number>> = { auth: 401, rate_limit: 429, bad_request: 400, not_distributor: 400 };

export interface ProviderGuardOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Esperas entre reintentos; su longitud es el máximo de reintentos. */
  backoffMs?: number[];
  /** Límites por minuto; sin indicar, los del entorno. */
  limits?: ProviderLimits;
}

export class ProviderGuard {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly backoff: number[];
  private readonly limits: ProviderLimits;
  private readonly hits = new Map<string, number[]>();
  private readonly cache = new Map<string, { until: number; value: unknown }>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(o: ProviderGuardOptions = {}) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.backoff = o.backoffMs ?? [250, 1_000];
    this.limits = o.limits ?? providerLimitsFromEnv();
  }

  async run<T>(req: GuardedRequest, exec: () => Promise<T>): Promise<T> {
    const read = req.method === "GET" && !NOT_SAFE.has(req.path);
    if (!read) {
      // Una escritura deja viejas las lecturas guardadas y las que estuvieran en curso de esa cuenta.
      this.forget(req.account);
      try {
        this.take(req);
        return await this.attempt(req, exec);
      } finally {
        this.forget(req.account);
      }
    }
    const key = `${req.account}|${req.scope ?? ""}|${req.path}?${paramsString(req.params ?? {})}`;
    const hit = this.cache.get(key);
    if (hit && hit.until > this.now()) return structuredClone(hit.value) as T;
    let p = this.inflight.get(key) as Promise<T> | undefined;
    if (!p) {
      p = this.retrying(req, exec);
      this.inflight.set(key, p);
      const ttl = TTL_MS.find(([path]) => req.path.startsWith(path))?.[1];
      const mine = p;
      void p.then(
        (value) => {
          // Si una escritura la invalidó entretanto, no se guarda.
          if (this.inflight.get(key) !== mine) return;
          this.inflight.delete(key);
          if (ttl) this.cache.set(key, { until: this.now() + ttl, value });
        },
        () => { if (this.inflight.get(key) === mine) this.inflight.delete(key); },
      );
    }
    return structuredClone(await p) as T;
  }

  private forget(account: string) {
    for (const m of [this.cache, this.inflight] as Array<Map<string, unknown>>) {
      for (const k of Array.from(m.keys())) if (k.startsWith(`${account}|`)) m.delete(k);
    }
  }

  /** Apunta la petición en la ventana de un minuto o la rechaza sin enviarla. */
  private take(req: GuardedRequest) {
    const t = this.now();
    const buckets: Array<[string, number]> = [[req.account, this.limits.perMinute]];
    if (req.path.startsWith("/v1/statistics/")) buckets.push([`${req.account}|statistics`, this.limits.statisticsPerMinute]);
    const windows = buckets.map(([key, max]) => {
      const list = (this.hits.get(key) ?? []).filter((x) => x > t - 60_000);
      this.hits.set(key, list);
      if (list.length >= max) {
        const wait = Math.ceil((list[0] + 60_000 - t) / 1000);
        throw new ZadarmaError("rate_limit", `Se ha alcanzado el límite de peticiones a Zadarma: vuelve a intentarlo en ${wait} s.`);
      }
      return list;
    });
    for (const w of windows) w.push(t);
  }

  private async attempt<T>(req: GuardedRequest, exec: () => Promise<T>): Promise<T> {
    const t0 = this.now();
    try {
      const r = await exec();
      meterProviderAttempt(req.path, this.now() - t0, 200);
      return r;
    } catch (e) {
      meterProviderAttempt(req.path, this.now() - t0, e instanceof ZadarmaError ? STATUS[e.kind] ?? null : null);
      throw e;
    }
  }

  private async retrying<T>(req: GuardedRequest, exec: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      this.take(req);
      try {
        return await this.attempt(req, exec);
      } catch (e) {
        const kind = e instanceof ZadarmaError ? e.kind : null;
        // Un timeout ya ha hecho esperar mucho: un solo reintento. El resto de errores no se arregla repitiendo.
        const max = kind === "unavailable" ? this.backoff.length : kind === "timeout" ? Math.min(1, this.backoff.length) : 0;
        // Las estadísticas tienen pocas peticiones por minuto: no se gastan en reintentos.
        if (i >= max || req.path.startsWith("/v1/statistics/")) throw e;
        meterRetry();
        await this.sleep(this.backoff[i]);
      }
    }
  }
}

/** Guardia compartida del proceso. */
export const providerGuard = new ProviderGuard();

/** Método de la interfaz → petición equivalente (para aplicar las mismas reglas al proveedor simulado). */
const ROUTES: Record<keyof ZadarmaApi, [GuardedRequest["method"], string]> = {
  balance: ["GET", "/v1/info/balance/"], price: ["GET", "/v1/info/price/"], tariff: ["GET", "/v1/tariff/"], tariffCatalog: ["GET", "/v1/info/lists/tariffs/"], statistics: ["GET", "/v1/statistics/"],
  countries: ["GET", "/v1/direct_numbers/countries/"], destinations: ["GET", "/v1/direct_numbers/country/"], availableNumbers: ["GET", "/v1/direct_numbers/available/"],
  orderNumber: ["POST", "/v1/direct_numbers/order/"], listNumbers: ["GET", "/v1/direct_numbers/"], prolongNumber: ["POST", "/v1/direct_numbers/prolong/"],
  setAutorenew: ["PUT", "/v1/direct_numbers/autoprolongation/"], setReceiveSms: ["PUT", "/v1/direct_numbers/receive_sms/"], setNumberSip: ["PUT", "/v1/direct_numbers/set_sip_id/"],
  documentIssues: ["GET", "/v1/direct_numbers/checking-wrongs/"], documentGroupCreate: ["POST", "/v1/documents/groups/create/"], documentGroupUpdate: ["PUT", "/v1/documents/groups/update/"],
  documentUpload: ["POST", "/v1/documents/upload/"], documentGroupValid: ["GET", "/v1/documents/groups/valid/"], documentFiles: ["GET", "/v1/documents/files"],
  listExtensions: ["GET", "/v1/pbx/internal/"], extensionInfo: ["GET", "/v1/pbx/internal/info/"], createExtensions: ["POST", "/v1/pbx/internal/create/"],
  setExtensionRecording: ["PUT", "/v1/pbx/internal/recording/"], setRedirection: ["POST", "/v1/pbx/redirection/"], createIvr: ["POST", "/v1/pbx/ivr/create/"], ivrMenus: ["GET", "/v1/pbx/ivr/"], editScenario: ["PUT", "/v1/pbx/ivr/scenario/edit/"], ivrScenarios: ["GET", "/v1/pbx/ivr/scenario/"],
  createScenario: ["POST", "/v1/pbx/ivr/scenario/create/"], createExtLine: ["POST", "/pbx/ext_lines/create/"], callback: ["GET", "/v1/request/callback/"],
  recordingLink: ["GET", "/v1/pbx/record/request/"], callWebhookInfo: ["GET", "/v1/pbx/callinfo/"], setCallWebhook: ["POST", "/v1/pbx/callinfo/url/"], setSmsWebhook: ["POST", "/v1/pbx/webhooks/url/"],
  webrtcKey: ["GET", "/v1/webrtc/get_key/"], webrtcInfo: ["GET", "/v1/webrtc/"], webrtcCreate: ["POST", "/v1/webrtc/create/"], webrtcAddDomain: ["POST", "/v1/webrtc/domain/"], listSipLogins: ["GET", "/v1/sip/"], smsSenders: ["GET", "/v1/sms/senderid/"], sendSms: ["POST", "/v1/sms/send/"],
  resellerInfo: ["GET", "/v1/reseller/account/info/"], resellerAccount: ["GET", "/v1/reseller/account/info/"], resellerUsers: ["GET", "/v1/reseller/users/list/"], registerUser: ["POST", "/v1/reseller/users/registration/new/"], confirmRegistration: ["POST", "/v1/reseller/users/registration/confirm/"],
  findUser: ["GET", "/v1/reseller/users/find/"], topupUser: ["POST", "/v1/reseller/users/topup/"], userApiKeys: ["GET", "/v1/reseller/users/api_key/"],
  addContactPhone: ["POST", "/v1/reseller/users/phones/add/"], proveContactPhone: ["POST", "/v1/reseller/users/phones/prove_by_sms"], confirmContactPhone: ["POST", "/v1/reseller/users/phones/confirm"],
};

export function guardApi(api: ZadarmaApi, account: string, guard: ProviderGuard = providerGuard): ZadarmaApi {
  return new Proxy(api, {
    get(target, prop) {
      const route = ROUTES[prop as keyof ZadarmaApi];
      const fn = Reflect.get(target, prop) as (...a: unknown[]) => Promise<unknown>;
      if (!route) return fn;
      const [method, path] = route;
      return (...args: unknown[]) => guard.run({ account, method, path, params: { args: JSON.stringify(args) } }, () => fn.apply(target, args));
    },
  });
}
