/**
 * Navegador para recorrer una web con la salida de red controlada: todo el tráfico pasa por un proxy local propio
 * (`studioRefProxy.ts`), con entorno limpio y perfil desechable (`launchIsolatedBrowser`). Lo usan las capturas y la
 * comprobación de cookies de la web de cada empresa; cerrar el navegador cierra también su proxy.
 */
import type { Browser, Target } from "puppeteer-core";
import { systemResolver, type Resolver } from "./hotelIcalFetch";
import { launchIsolatedBrowser, type IsolatedLaunchOptions } from "./pdfGenerator";
import { startRefProxy, type Connector, type ProxyLimits } from "./studioRefProxy";

/** Argumentos de red del navegador: todo por el proxy indicado y ninguna otra salida. */
export function isolationArgs(proxyPort: number): string[] {
  return [
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    "--disable-quic",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--dns-prefetch-disable",
    "--no-pings",
    "--disable-component-update",
    "--disable-domain-reliability",
    "--disable-breakpad",
    "--renderer-process-limit=2",
    "--js-flags=--max-old-space-size=256",
  ];
}

/** Primero IPv4: el contenedor puede no tener salida IPv6. Todas las direcciones se validan igualmente. */
export const ipv4First = (resolve: Resolver): Resolver => async (h) => [...(await resolve(h))].sort((a, b) => a.family - b.family);

/** Se ejecuta en cada documento antes que sus guiones: una captura no necesita ventanas, workers ni conexiones persistentes. */
export const DISABLED_PAGE_APIS = ["Worker", "SharedWorker", "WebSocket", "WebSocketStream", "WebTransport", "RTCPeerConnection", "webkitRTCPeerConnection"];
export function disablePageApis(names: string[]): void {
  const w = globalThis as unknown as Record<string, unknown>;
  for (const n of [...names, "open"]) {
    try { Object.defineProperty(w, n, { value: n === "open" ? () => null : undefined, configurable: false, writable: false }); } catch { /* ya bloqueado */ }
  }
}

/** Holgura para una web real con CDN, fuentes, mapas y vídeos. */
export const OWN_CAPTURE_PROXY_LIMITS: Partial<ProxyLimits> = { maxBytes: 150 * 1024 * 1024, maxConnections: 600, maxOpen: 128, maxHosts: 120 };
/** La comprobación de cookies recorre varias páginas en cinco escenarios. */
export const AUDIT_PROXY_LIMITS: Partial<ProxyLimits> = { maxBytes: 1024 * 1024 * 1024, maxConnections: 6_000, maxOpen: 192, maxHosts: 300 };

export interface GuardedDeps {
  resolve?: Resolver;
  connect?: Connector;
  launch?: (args: string[], opts: IsolatedLaunchOptions) => Promise<Browser>;
}

/**
 * Sin sandbox de Chromium, como el resto de navegadores del producto: el contenedor actual no lo permite y estas funciones solo
 * abren la web de la propia empresa. La salida de red, el entorno y el perfil sí quedan aislados.
 */
export async function launchGuardedBrowser(limits: Partial<ProxyLimits>, deps: GuardedDeps = {}): Promise<Browser> {
  const proxy = await startRefProxy({ resolve: ipv4First(deps.resolve ?? systemResolver), connect: deps.connect, limits });
  let browser: Browser;
  try {
    browser = await (deps.launch ?? launchIsolatedBrowser)(isolationArgs(proxy.port), { sandbox: false, timeoutMs: 60_000, protocolTimeoutMs: 90_000 });
  } catch (e) {
    await proxy.close();
    throw e;
  }
  const close = browser.close.bind(browser);
  browser.close = async () => {
    try { await close(); } finally { await proxy.close(); }
  };
  browser.once("disconnected", () => void proxy.close());
  // Las ventanas que abra una página se cierran
  browser.on("targetcreated", (t: Target) => {
    if (t.type() === "page" && t.opener()) void t.page().then((p) => p?.close()).catch(() => {});
  });
  return browser;
}
