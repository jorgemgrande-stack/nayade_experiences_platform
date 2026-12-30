import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import net from "node:net";
import { startRefProxy, parseTarget, limitResolver, DNS_CONCURRENCY, type Connector } from "./studioRefProxy";
import { isolatedBrowserEnv, launchIsolatedBrowser } from "./pdfGenerator";
import { CAPTURE_LIMITS, isolationArgs, CAPTURE_SERVER_ENV, captureServerEnabled, getCaptureStatus, writeAllowedHosts, CaptureError, captureReference, hostAllowed, parseHosts, resetCaptureState } from "./studioRefCapture";
import type { Resolver } from "./hotelIcalFetch";

/** Pide un túnel al proxy y devuelve la línea de estado y el socket. */
function tunnel(port: number, authority: string, line = `CONNECT ${authority} HTTP/1.1`): Promise<{ status: number; socket: net.Socket }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port }, () => socket.write(`${line}\r\nHost: ${authority}\r\n\r\n`));
    socket.once("data", (d) => resolve({ status: Number(d.toString().split(" ")[1]), socket }));
    socket.once("error", reject);
    socket.once("close", () => reject(new Error("cerrado")));
  });
}
const closedOf = (s: net.Socket) => new Promise<void>((r) => (s.destroyed ? r() : s.once("close", () => r())));

const PUBLIC: Resolver = async () => [{ address: "93.184.216.34", family: 4 }];
const resolver = (map: Record<string, string>): Resolver => async (h) => (map[h] ? [{ address: map[h], family: map[h].includes(":") ? 6 : 4 }] : []);

interface Req { url: () => string; method: () => string; isNavigationRequest: () => boolean; frame: () => unknown; abort: () => Promise<void>; continue: () => Promise<void> }
function fake(opts: { onGoto?: (fire: (r: Partial<Req> & { u: string }) => Promise<string>) => Promise<void>; png?: Buffer } = {}) {
  const launched: string[][] = [];
  let handler: ((r: Req) => void) | null = null;
  const main = {};
  const state: { closed: number; context?: unknown; target?: (t: unknown) => void; dialog?: (d: unknown) => void } = { closed: 0 };
  const fire = (r: Partial<Req> & { u: string }): Promise<string> =>
    new Promise((resolve) => {
      handler?.({ url: () => r.u, method: r.method ?? (() => "GET"), isNavigationRequest: r.isNavigationRequest ?? (() => false), frame: r.frame ?? (() => ({})), abort: async () => resolve("abort"), continue: async () => resolve("continue") });
    });
  const page = {
    mainFrame: () => main,
    setBypassServiceWorker: async () => {}, setRequestInterception: async () => {}, evaluateOnNewDocument: async () => {},
    on: (e: string, h: (r: never) => void) => { if (e === "request") handler = h as never; else if (e === "dialog") state.dialog = h as never; },
    setViewport: async () => {},
    goto: async () => { await opts.onGoto?.((r) => fire({ ...r, frame: r.frame ?? (() => main) })); },
    addStyleTag: async () => {},
    createCDPSession: async () => ({
      send: async (m: string) => {
        if (m === "Page.getFrameTree") return { frameTree: { frame: { id: "f" } } };
        if (m !== "Runtime.evaluate") return { executionContextId: 1 };
        return { result: { value: { height: 2000, elements: [{ tag: "H1", x: 0, y: 10, width: 300, height: 40, style: { color: "rgb(10, 20, 30)", evil: "x" } }] } } };
      },
      detach: async () => {},
    }),
    screenshot: async () => opts.png ?? Buffer.from("png"),
  };
  const browser = {
    createBrowserContext: async (o?: unknown) => { state.context = o; return { newPage: async () => page }; },
    on: (_e: string, h: (t: unknown) => void) => { state.target = h; },
    close: async () => { state.closed++; },
  };
  return { launched, state, page, launch: async (args: string[]) => { launched.push(args); return browser as never; } };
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
  it("sale solo por el proxy propio, devuelve imagen y solo las propiedades permitidas, y cierra todo", async () => {
    const f = fake();
    const r = await captureReference("https://www.ejemplo.com/home", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC });
    const port = Number(/^--proxy-server=http:\/\/127\.0\.0\.1:(\d+)$/.exec(f.launched[0][0])?.[1]);
    expect(f.launched[0]).toEqual(isolationArgs(port));
    expect(f.launched[0]).toContain("--proxy-bypass-list=<-loopback>");
    expect(f.launched[0]).toContain("--disable-quic");
    expect(f.launched[0].join(" ")).not.toMatch(/sandbox/);
    expect(f.state.context).toEqual({ downloadBehavior: { policy: "deny" } });
    expect(f.state.closed).toBe(1);
    // El proxy ya no escucha
    await expect(tunnel(port, "www.ejemplo.com:443")).rejects.toThrow();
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
    // El nombre interno pasa este filtro y lo rechaza el proxy, que es quien resuelve (ver «proxy de salida»)
    expect(out).toEqual(["continue", "abort", "abort", "abort", "abort", "continue", "continue", "continue"]);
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

describe("navegador sin descargas, diálogos ni otras ventanas", () => {
  it("cierra ventanas nuevas y descarta diálogos", async () => {
    let closedOther = 0, dismissed = 0;
    const f = fake({ onGoto: async () => {
      f.state.target?.({ type: () => "page", page: async () => ({ close: async () => { closedOther++; } }) });
      f.state.target?.({ type: () => "page", page: async () => f.page });
      f.state.dialog?.({ dismiss: async () => { dismissed++; } });
    } });
    await captureReference("https://ejemplo.com/", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC });
    expect([closedOther, dismissed]).toEqual([1, 1]);
  });
  it("tope de peticiones de la página", async () => {
    const out: string[] = [];
    const f = fake({ onGoto: async (fire) => { for (let i = 0; i <= CAPTURE_LIMITS.requests; i++) out.push(await fire({ u: `https://ejemplo.com/${i}.png` })); } });
    await captureReference("https://ejemplo.com/", 390, { allowed: ["ejemplo.com"], launch: f.launch, settleMs: 0, resolve: PUBLIC });
    expect(out.filter((x) => x === "continue")).toHaveLength(CAPTURE_LIMITS.requests);
    expect(out[out.length - 1]).toBe("abort");
  });
  it("plazo total: falla, cierra el navegador y libera el turno, también si el arranque llega tarde", async () => {
    const hung = fake({ onGoto: () => new Promise<void>(() => {}) });
    const deps = { allowed: ["ejemplo.com"], settleMs: 0, resolve: PUBLIC, timeoutMs: 100 };
    await expect(captureReference("https://ejemplo.com/", 390, { ...deps, launch: hung.launch })).rejects.toMatchObject({ code: "failed" });
    expect(hung.state.closed).toBe(1);
    const slow = fake();
    await expect(captureReference("https://ejemplo.com/", 390, { ...deps, launch: async (a) => { await new Promise((r) => setTimeout(r, 250)); return slow.launch(a); } })).rejects.toMatchObject({ code: "failed" });
    // Mientras el navegador siga arrancando, el turno no se libera
    await expect(captureReference("https://ejemplo.com/", 390, { ...deps, launch: fake().launch })).rejects.toMatchObject({ code: "busy" });
    await new Promise((r) => setTimeout(r, 300));
    expect(slow.state.closed).toBe(1);
    await captureReference("https://ejemplo.com/", 390, { ...deps, launch: fake().launch });
  });
  it("si el navegador no arranca, falla sin segundo intento y libera el turno", async () => {
    let attempts = 0;
    const deps = { allowed: ["ejemplo.com"], settleMs: 0, resolve: PUBLIC };
    await expect(captureReference("https://ejemplo.com/", 390, { ...deps, launch: async () => { attempts++; throw new Error("No usable sandbox"); } })).rejects.toMatchObject({ code: "failed" });
    expect(attempts).toBe(1);
    await captureReference("https://ejemplo.com/", 390, { ...deps, launch: fake().launch });
  });
  it("entorno del navegador sin variables de la aplicación y sin admitir la desactivación del sandbox", async () => {
    const env = isolatedBrowserEnv("/tmp/x", { PATH: "/usr/bin", DATABASE_URL: "sintetico", JWT_SECRET: "sintetico", HOME: "/root" });
    expect(env.PATH).toBe("/usr/bin");
    expect(env.HOME).toBe("/tmp/x");
    expect(Object.keys(env)).not.toContain("DATABASE_URL");
    expect(Object.keys(env)).not.toContain("JWT_SECRET");
    await expect(launchIsolatedBrowser(["--no-sandbox"])).rejects.toThrow(/no admitido/);
  });
});

describe("proxy de salida de la captura", () => {
  const PUB = "93.184.216.34";
  const map = resolver({ "a.ejemplo.com": PUB, "b.ejemplo.com": PUB, "interno.ejemplo.com": "10.0.0.7" });
  /** Servidor local que simula el destino; el conector anota la dirección a la que se habría conectado. */
  async function upstream() {
    const server = net.createServer((s) => { s.on("error", () => {}); s.on("data", (d) => s.write(d)); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const dialed: string[] = [];
    const connect: Connector = (a) => { dialed.push(a.address); return net.connect({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port }); };
    return { server, dialed, connect };
  }

  it("solo admite nombres de dominio al puerto 443", () => {
    expect(parseTarget("A.Ejemplo.com:443")).toBe("a.ejemplo.com");
    for (const bad of ["ejemplo.com:80", "ejemplo.com:8443", "localhost:443", "x.internal:443", "127.0.0.1:443", "93.184.216.34:443", "0x7f.1:443", "2130706433:443", "[::1]:443", "ejemplo:443", "u@ejemplo.com:443", "ejemplo.com"]) expect(parseTarget(bad), bad).toBeNull();
  });
  it("conecta a la dirección validada (una sola resolución) y rechaza lo demás", async () => {
    const u = await upstream();
    let dns = 0;
    const p = await startRefProxy({ resolve: (h) => { dns++; return map(h); }, connect: u.connect });
    try {
      for (let i = 0; i < 2; i++) {
        const t = await tunnel(p.port, "a.ejemplo.com:443");
        expect(t.status).toBe(200);
        const echo = new Promise<string>((r) => t.socket.once("data", (d) => r(d.toString())));
        t.socket.write("hola");
        expect(await echo).toBe("hola");
        t.socket.destroy();
      }
      expect(dns).toBe(1);
      expect(u.dialed).toEqual([PUB, PUB]);
      expect((await tunnel(p.port, "interno.ejemplo.com:443")).status).toBe(403);
      expect((await tunnel(p.port, "127.0.0.1:443")).status).toBe(403);
      expect((await tunnel(p.port, "a.ejemplo.com:22")).status).toBe(403);
      expect((await tunnel(p.port, "a.ejemplo.com", "GET http://a.ejemplo.com/ HTTP/1.1")).status).toBe(403);
      expect(u.dialed).toHaveLength(2);
    } finally {
      await p.close();
      u.server.close();
    }
  });
  it("limita túneles, nombres y bytes", async () => {
    const u = await upstream();
    const p = await startRefProxy({ resolve: map, connect: u.connect, limits: { maxConnections: 2, maxHosts: 1, maxBytes: 10 } });
    try {
      const t = await tunnel(p.port, "a.ejemplo.com:443");
      expect((await tunnel(p.port, "b.ejemplo.com:443")).status).toBe(429);
      t.socket.write("x".repeat(64));
      await closedOf(t.socket);
      expect(p.stats().overBudget).toBe(true);
      expect((await tunnel(p.port, "a.ejemplo.com:443")).status).toBe(403);
    } finally {
      await p.close();
      u.server.close();
    }
  });
});

describe("resolución acotada", () => {
  it("una consulta por nombre, pocas a la vez y con tope de nombres", async () => {
    let active = 0, peak = 0, calls = 0;
    const slow: Resolver = async () => { calls++; peak = Math.max(peak, ++active); await new Promise((r) => setTimeout(r, 10)); active--; return [{ address: "93.184.216.34", family: 4 }]; };
    const r = limitResolver(slow, 8);
    await Promise.all(Array.from({ length: 16 }, (_, i) => r(`h${i % 8}.ejemplo.com`)));
    expect([calls, peak]).toEqual([8, DNS_CONCURRENCY]);
    await expect(r("otro.ejemplo.com")).rejects.toThrow(/Demasiados/);
    expect(calls).toBe(8);
  });
});
