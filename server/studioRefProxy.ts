/**
 * Proxy de salida propio de UNA captura de referencia (ver `studioRefCapture.ts`). Escucha solo en 127.0.0.1, dura lo que dura la
 * captura y es la única salida de red de su navegador. Deniega ante la duda:
 *  - solo túneles `CONNECT` al puerto 443 hacia un NOMBRE de dominio público (ni direcciones IP literales ni nombres internos);
 *    cualquier otra petición se rechaza;
 *  - resuelve cada nombre una sola vez, lo rechaza si alguna dirección no es pública y conecta a la dirección ya validada;
 *  - limita túneles, túneles simultáneos, nombres distintos y bytes transferidos (en los dos sentidos).
 */
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { normalizeFeedUrl } from "./hotelIcal";
import { resolvePublicTarget, type ResolvedAddress, type Resolver } from "./hotelIcalFetch";

export const PROXY_LIMITS = { maxBytes: 30 * 1024 * 1024, maxConnections: 200, maxOpen: 48, maxHosts: 40, connectMs: 8_000, headerBytes: 8 * 1024 } as const;
export type ProxyLimits = { [K in keyof typeof PROXY_LIMITS]: number };

export type Connector = (address: ResolvedAddress) => net.Socket;
const tlsPortConnector: Connector = (a) => net.connect({ host: a.address, port: 443, family: a.family });

/** Consultas DNS simultáneas de los navegadores, en todo el proceso: comparten los hilos con el resto de la aplicación. */
export const DNS_CONCURRENCY = 2;
let dnsActive = 0;
const dnsQueue: Array<() => void> = [];
async function withDnsSlot<T>(work: () => Promise<T>): Promise<T> {
  if (dnsActive >= DNS_CONCURRENCY) await new Promise<void>((r) => dnsQueue.push(r));
  else dnsActive++;
  try {
    return await work();
  } finally {
    const next = dnsQueue.shift();
    if (next) next();
    else dnsActive--;
  }
}

/** Resolutor acotado de una navegación: cada nombre una vez, como mucho `maxHosts` nombres y pocas consultas a la vez. */
export function limitResolver(resolve: Resolver, maxHosts: number): Resolver {
  const seen = new Map<string, ReturnType<Resolver>>();
  return (host) => {
    let p = seen.get(host);
    if (!p) {
      if (seen.size >= maxHosts) return Promise.reject(new Error("Demasiados nombres distintos."));
      seen.set(host, (p = withDnsSlot(() => resolve(host))));
    }
    return p;
  };
}

export interface RefProxy {
  port: number;
  stats: () => { connections: number; bytes: number; rejected: number; overBudget: boolean };
  close: () => Promise<void>;
}

/** Nombre y puerto de un `CONNECT`, o `null` si el destino no es admisible. */
export function parseTarget(authority: string): string | null {
  const m = /^([a-z0-9._-]{1,253}):443$/i.exec(authority);
  if (!m) return null;
  const host = m[1].toLowerCase().replace(/\.$/, "");
  const norm = normalizeFeedUrl(`https://${host}/`);
  if (!norm.ok) return null;
  // La forma normalizada convierte las escrituras numéricas en una IP: ninguna IP literal pasa
  const normalized = new URL(norm.url).hostname;
  if (normalized !== host || net.isIP(normalized)) return null;
  return host;
}

export async function startRefProxy(opts: { resolve: Resolver; pinned?: Record<string, ResolvedAddress>; connect?: Connector; limits?: Partial<ProxyLimits> }): Promise<RefProxy> {
  const limits: ProxyLimits = { ...PROXY_LIMITS, ...opts.limits };
  const connect = opts.connect ?? tlsPortConnector;
  const addresses = new Map<string, Promise<ResolvedAddress>>();
  for (const [h, a] of Object.entries(opts.pinned ?? {})) addresses.set(h.toLowerCase(), Promise.resolve(a));
  const sockets = new Set<Duplex>();
  let connections = 0;
  let open = 0;
  let bytes = 0;
  let rejected = 0;
  let overBudget = false;
  let closed = false;
  // Lo que quede en cola al cerrar ya no se consulta
  const resolve = limitResolver(async (h) => { if (closed) throw new Error("cerrado"); return opts.resolve(h); }, limits.maxHosts);

  const track = (s: Duplex) => {
    sockets.add(s);
    s.on("error", () => s.destroy());
    s.once("close", () => sockets.delete(s));
  };
  const deny = (client: Duplex, status = "403 Forbidden") => {
    rejected++;
    client.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  };
  const cut = () => { for (const s of Array.from(sockets)) s.destroy(); };
  const count = (n: number) => {
    bytes += n;
    if (bytes > limits.maxBytes) { overBudget = true; cut(); }
  };
  const addressOf = (host: string): Promise<ResolvedAddress> | null => {
    let p = addresses.get(host);
    if (!p) {
      if (addresses.size >= limits.maxHosts) return null;
      addresses.set(host, (p = resolvePublicTarget(new URL(`https://${host}/`), resolve)));
    }
    return p;
  };

  const server = http.createServer({ maxHeaderSize: limits.headerBytes }, (_req, res) => {
    rejected++;
    res.writeHead(403, { Connection: "close", "Content-Length": "0" }).end();
  });
  server.on("upgrade", (_req, socket) => { rejected++; socket.destroy(); });
  server.on("clientError", (_e, socket) => socket.destroy());
  server.on("connection", (s) => track(s));
  server.on("connect", (req, client: Duplex, head: Buffer) => {
    client.on("error", () => client.destroy());
    const host = parseTarget(req.url ?? "");
    if (closed || overBudget || !host) return deny(client);
    if (connections >= limits.maxConnections || open >= limits.maxOpen) return deny(client, "429 Too Many Requests");
    const pending = addressOf(host);
    if (!pending) return deny(client, "429 Too Many Requests");
    connections++;
    open++;
    client.once("close", () => { open--; });
    pending.then(
      (address) => {
        if (closed || overBudget || client.destroyed) return void client.destroy();
        const upstream = connect(address);
        track(upstream);
        const timer = setTimeout(() => upstream.destroy(), limits.connectMs);
        upstream.once("close", () => { clearTimeout(timer); client.destroy(); });
        client.once("close", () => upstream.destroy());
        upstream.once("connect", () => {
          clearTimeout(timer);
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length) { count(head.length); upstream.write(head); }
          client.on("data", (c: Buffer) => count(c.length));
          upstream.on("data", (c: Buffer) => count(c.length));
          client.pipe(upstream);
          upstream.pipe(client);
        });
      },
      () => deny(client),
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    stats: () => ({ connections, bytes, rejected, overBudget }),
    close: async () => {
      if (closed) return;
      closed = true;
      const done = new Promise<void>((resolve) => server.close(() => resolve()));
      cut();
      await done;
    },
  };
}
