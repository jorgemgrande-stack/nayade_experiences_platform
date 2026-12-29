import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTURE_LIMITS, CAPTURE_SERVER_ENV, captureServerEnabled, getCaptureStatus, writeAllowedHosts, CaptureError, captureReference, hostAllowed, parseHosts, resetCaptureState } from "./studioRefCapture";
import type { Resolver } from "./hotelIcalFetch";

const PUBLIC: Resolver = async () => [{ address: "93.184.216.34", family: 4 }];
const resolver = (map: Record<string, string>): Resolver => async (h) => (map[h] ? [{ address: map[h], family: map[h].includes(":") ? 6 : 4 }] : []);

interface Req { url: () => string; method: () => string; isNavigationRequest: () => boolean; frame: () => unknown; abort: () => Promise<void>; continue: () => Promise<void> }
function fake(opts: { onGoto?: (fire: (r: Partial<Req> & { u: string }) => Promise<string>) => Promise<void>; png?: Buffer } = {}) {
  const launched: string[][] = [];
  let handler: ((r: Req) => void) | null = null;
  const main = {};
  const fire = (r: Partial<Req> & { u: string }): Promise<string> =>
    new Promise((resolve) => {
      handler?.({ url: () => r.u, method: r.method ?? (() => "GET"), isNavigationRequest: r.isNavigationRequest ?? (() => false), frame: r.frame ?? (() => ({})), abort: async () => resolve("abort"), continue: async () => resolve("continue") });
    });
  const page = {
    mainFrame: () => main,
    setBypassServiceWorker: async () => {}, setRequestInterception: async () => {},
    on: (_e: string, h: (r: Req) => void) => { handler = h; },
    setViewport: async () => {},
    goto: async () => { await opts.onGoto?.((r) => fire({ ...r, frame: r.frame ?? (() => main) })); },
    addStyleTag: async () => {},
    evaluate: async () => ({ height: 2000, elements: [{ tag: "H1", x: 0, y: 10, width: 300, height: 40, style: { color: "rgb(10, 20, 30)", evil: "x" } }] }),
    screenshot: async () => opts.png ?? Buffer.from("png"),
  };
  const browser = { createBrowserContext: async () => ({ newPage: async () => page }), close: async () => {} };
  return { launched, launch: async (args: string[]) => { launched.push(args); return browser as never; } };
}

vi.mock("./db", () => ({ getDb: async () => null }));
beforeEach(() => { resetCaptureState(); vi.stubEnv(CAPTURE_SERVER_ENV, "1"); });
afterEach(() => vi.unstubAllEnvs());

describe("interruptor de servidor", () => {
  it("solo 1 o true lo encienden", () => {
    expect(captureServerEnabled({})).toBe(false);
    expect(captureServerEnabled({ [CAPTURE_SERVER_ENV]: "0" })).toBe(false);
    expect(captureServerEnabled({ [CAPTURE_SERVER_ENV]: "yes" })).toBe(false);
    expect(captureServerEnabled({ [CAPTURE_SERVER_ENV]: "1" })).toBe(true);
    expect(captureServerEnabled({ [CAPTURE_SERVER_ENV]: "TRUE" })).toBe(true);
  });
  it("apagado: no lanza el navegador ni resuelve DNS aunque haya dominios autorizados", async () => {
    vi.stubEnv(CAPTURE_SERVER_ENV, "");
    const f = fake();
    let dns = 0;
    const e = await captureReference("https://ejemplo.com", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: async () => { dns++; return [{ address: "93.184.216.34", family: 4 }]; } }).catch((x) => x);
    expect(e).toBeInstanceOf(CaptureError);
    expect(e.code).toBe("forbidden");
    expect(e.message).toContain("disabled_by_server");
    expect(f.launched).toHaveLength(0);
    expect(dns).toBe(0);
  });
  it("apagado: no se guarda una lista no vacía; getCaptureStatus lo refleja", async () => {
    vi.stubEnv(CAPTURE_SERVER_ENV, "");
    await expect(writeAllowedHosts("ejemplo.com")).rejects.toMatchObject({ code: "forbidden" });
    expect((await getCaptureStatus()).serverEnabled).toBe(false);
    vi.stubEnv(CAPTURE_SERVER_ENV, "true");
    expect((await getCaptureStatus()).serverEnabled).toBe(true);
  });
});

describe("ES-048 captura de URL: lista de dominios", () => {
  it("saneado y subdominios", () => {
    expect(parseHosts("Ejemplo.com, https://otro.org/ruta ; *.sub.dom.net\nmalo, 10.0.0.1, localhost")).toEqual(["ejemplo.com", "otro.org", "sub.dom.net"]);
    expect(hostAllowed("www.ejemplo.com", ["ejemplo.com"])).toBe(true);
    expect(hostAllowed("ejemplo.com", ["ejemplo.com"])).toBe(true);
    expect(hostAllowed("malejemplo.com", ["ejemplo.com"])).toBe(false);
    expect(hostAllowed("ejemplo.com.evil.org", ["ejemplo.com"])).toBe(false);
  });
});

describe("ES-048 captura de URL: rechazos antes de abrir el navegador", () => {
  const d = (over = {}) => ({ allowed: ["ejemplo.com"], launch: fake().launch, settleMs: 0, resolve: PUBLIC, ...over });
  const rej = async (url: string, w = 390, over = {}) => { const e = await captureReference(url, w, d(over)).catch((x) => x); expect(e).toBeInstanceOf(CaptureError); return e as CaptureError; };

  it("apagada sin lista, dominio no autorizado y esquemas/puertos/credenciales raros", async () => {
    expect((await rej("https://ejemplo.com", 390, { allowed: [] })).code).toBe("forbidden");
    expect((await rej("https://otra.com")).code).toBe("forbidden");
    await rej("http://ejemplo.com");
    await rej("file:///etc/passwd");
    await rej("https://ejemplo.com:8443/");
    await rej("https://user:pw@ejemplo.com/");
    await rej("https://localhost/");
    await rej("https://127.0.0.1/");
    await rej("https://0x7f.1/");
    await rej("https://[::1]/");
    await rej("");
  });
  it("DNS que devuelve una IP privada o de metadatos", async () => {
    await rej("https://ejemplo.com", 390, { resolve: resolver({ "ejemplo.com": "127.0.0.1" }) });
    await rej("https://ejemplo.com", 390, { resolve: resolver({ "ejemplo.com": "169.254.169.254" }) });
    await rej("https://ejemplo.com", 390, { resolve: resolver({ "ejemplo.com": "10.1.2.3" }) });
    await rej("https://ejemplo.com", 390, { resolve: resolver({ "ejemplo.com": "::ffff:127.0.0.1" }) });
  });
  it("ancho fuera de rango", async () => {
    await rej("https://ejemplo.com", 100);
    await rej("https://ejemplo.com", 9000);
  });
});

describe("ES-048 captura de URL: ejecución", () => {
  it("fija la IP validada, devuelve imagen y solo las propiedades permitidas; y una a la vez", async () => {
    const f = fake();
    const r = await captureReference("https://www.ejemplo.com/home", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC });
    expect(f.launched[0]).toEqual(["--host-resolver-rules=MAP www.ejemplo.com 93.184.216.34"]);
    expect(r.png.length).toBeGreaterThan(0);
    expect(r.height).toBe(2000);
    expect(r.elements[0].style).toEqual({ color: "rgb(10, 20, 30)" });
  });
  it("las peticiones del navegador se filtran: otros hosts en navegación, http, POST, privadas", async () => {
    const out: string[] = [];
    const f = fake({
      onGoto: async (fire) => {
        out.push(await fire({ u: "https://www.ejemplo.com/", isNavigationRequest: () => true }));
        out.push(await fire({ u: "https://otro.com/", isNavigationRequest: () => true }));
        out.push(await fire({ u: "http://cdn.ejemplo.com/a.png" }));
        out.push(await fire({ u: "https://cdn.ejemplo.com/a.png", method: () => "POST" }));
        out.push(await fire({ u: "https://cdn.ejemplo.com:8443/a.png" }));
        out.push(await fire({ u: "https://cdn.ejemplo.com/a.png" }));
        out.push(await fire({ u: "https://interno.ejemplo.com/a.png" }));
        out.push(await fire({ u: "data:image/png;base64,AAAA" }));
      },
    });
    await captureReference("https://www.ejemplo.com/", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: resolver({ "www.ejemplo.com": "93.184.216.34", "cdn.ejemplo.com": "93.184.216.35", "otro.com": "93.184.216.36", "interno.ejemplo.com": "192.168.1.5" }) });
    expect(out).toEqual(["continue", "abort", "abort", "abort", "abort", "continue", "abort", "continue"]);
  });
  it("redirecciones: no más de 3", async () => {
    const out: string[] = [];
    const f = fake({ onGoto: async (fire) => { for (let i = 0; i < 5; i++) out.push(await fire({ u: `https://www.ejemplo.com/${i}`, isNavigationRequest: () => true })); } });
    await captureReference("https://www.ejemplo.com/", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC });
    expect(out).toEqual(["continue", "continue", "continue", "continue", "abort"]);
  });
  it("cuota diaria y una captura a la vez", async () => {
    const f = fake();
    const deps = { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC, tenant: "t1" };
    for (let i = 0; i < CAPTURE_LIMITS.perDay; i++) await captureReference("https://ejemplo.com/", 390, deps);
    const e = await captureReference("https://ejemplo.com/", 390, deps).catch((x) => x);
    expect(e).toMatchObject({ code: "quota" });
    const g = fake({ onGoto: async () => { const second = await captureReference("https://ejemplo.com/", 390, { ...deps, tenant: "t2" }).catch((x) => x); expect(second).toMatchObject({ code: "busy" }); } });
    await captureReference("https://ejemplo.com/", 390, { ...deps, tenant: "t3", launch: g.launch, settleMs: 0 });
  });
  it("una captura enorme se rechaza", async () => {
    const f = fake({ png: Buffer.alloc(CAPTURE_LIMITS.maxBytes + 1) });
    const e = await captureReference("https://ejemplo.com/", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC }).catch((x) => x);
    expect(e).toBeInstanceOf(CaptureError);
  });
});
