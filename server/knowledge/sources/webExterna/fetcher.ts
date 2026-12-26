/**
 * Cliente HTTP de la importación web.
 *  - `HttpClient` es la costura inyectable: las pruebas usan fixtures o un servidor de laboratorio; en producción `NodeHttpClient`.
 *  - `SafeFetcher` aplica la política: URL permitida, DNS público, conexión FIJADA a la IP validada (sin segunda resolución),
 *    redirecciones manuales (solo dentro de los hosts autorizados), límite de tamaño, de tiempo y de peticiones.
 * Este módulo NO hace ninguna petición por sí mismo: solo cuando alguien lo llama con un cliente real.
 */
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import { assertAllowedUrl, resolvePublic, UrlRejected, type Resolver } from "./ssrf";
import { USER_AGENT, WEB_LIMITS } from "./types";

export interface HttpRequest {
  url: URL;
  /** IP ya validada a la que hay que conectar (el cliente NO debe volver a resolver el nombre). */
  address: string;
  maxBytes: number;
  timeoutMs: number;
  headers: Record<string, string>;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  /** Verdadero si se cortó la lectura por superar `maxBytes`. */
  truncated: boolean;
}
export interface HttpClient { get(req: HttpRequest): Promise<HttpResponse> }

/** Cliente real. `transport`/`port` existen solo para el servidor de laboratorio de las pruebas; en producción no se pasan. */
export class NodeHttpClient implements HttpClient {
  constructor(private readonly opts: { transport?: typeof http | typeof https; port?: number } = {}) {}
  get(req: HttpRequest): Promise<HttpResponse> {
    const transport = this.opts.transport ?? https;
    return new Promise((resolve, reject) => {
      const r = transport.request(
        {
          host: req.address,
          port: this.opts.port ?? 443,
          path: req.url.pathname + req.url.search,
          method: "GET",
          servername: req.url.hostname,
          headers: { ...req.headers, host: req.url.hostname },
          timeout: req.timeoutMs,
          agent: false,
        } as https.RequestOptions,
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          let truncated = false;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > req.maxBytes) { truncated = true; res.destroy(); return; }
            chunks.push(c);
          });
          const done = () => resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(", ") : String(v ?? "")])), body: Buffer.concat(chunks), truncated });
          res.on("end", done);
          res.on("close", () => { if (truncated) done(); });
          res.on("error", reject);
        },
      );
      r.on("timeout", () => r.destroy(new Error("timeout")));
      r.on("error", reject);
      r.end();
    });
  }
}

/** Resolución real: todas las direcciones A/AAAA. */
export const dnsResolver: Resolver = async (host) => (await dns.promises.lookup(host, { all: true })).map((a) => a.address);

export class RequestBudgetExceeded extends Error { constructor() { super("Se alcanzó el límite de peticiones de esta ejecución."); this.name = "RequestBudgetExceeded"; } }

export interface FetchResult {
  finalUrl: URL;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  truncated: boolean;
  redirects: number;
}

export class SafeFetcher {
  requests = 0;
  bytes = 0;
  private lastAt = 0;
  constructor(
    private readonly deps: { http: HttpClient; resolve: Resolver; hosts: readonly string[]; sleep?: (ms: number) => Promise<void>; delayMs?: number; maxRequests?: number; maxTotalBytes?: number },
  ) {}

  private async pace() {
    const d = this.deps.delayMs ?? WEB_LIMITS.requestDelayMs;
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    if (this.requests > 0 && d > 0) await sleep(d);
  }

  async get(raw: string | URL, accept = "text/html,application/xhtml+xml,text/plain;q=0.8"): Promise<FetchResult> {
    let url = assertAllowedUrl(raw, this.deps.hosts);
    for (let hop = 0; ; hop++) {
      if (this.requests >= (this.deps.maxRequests ?? WEB_LIMITS.maxRequestsPerRun)) throw new RequestBudgetExceeded();
      const addrs = await resolvePublic(url.hostname, this.deps.resolve);
      await this.pace();
      this.requests++;
      const budgetLeft = (this.deps.maxTotalBytes ?? WEB_LIMITS.maxTotalBytes) - this.bytes;
      if (budgetLeft <= 0) throw new RequestBudgetExceeded();
      const res = await this.deps.http.get({
        url, address: addrs[0], maxBytes: Math.min(WEB_LIMITS.maxPageBytes, budgetLeft), timeoutMs: WEB_LIMITS.timeoutMs,
        headers: { "user-agent": USER_AGENT, accept, "accept-language": "es,de;q=0.8,en;q=0.5", "accept-encoding": "identity" },
      });
      this.bytes += res.body.length;
      this.lastAt = Date.now();
      if (res.status >= 300 && res.status < 400 && res.headers.location) {
        if (hop >= WEB_LIMITS.maxRedirects) throw new UrlRejected("off_domain", "Demasiadas redirecciones.");
        let next: URL;
        try { next = new URL(res.headers.location, url); } catch { throw new UrlRejected("invalid_url", "Redirección no válida."); }
        // La redirección debe seguir en https y dentro de los hosts autorizados; si no, se rechaza (nunca se sigue).
        url = assertAllowedUrl(next, this.deps.hosts);
        continue;
      }
      return { finalUrl: url, status: res.status, headers: res.headers, body: res.body, truncated: res.truncated, redirects: hop };
    }
  }
}
