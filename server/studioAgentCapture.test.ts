import { describe, expect, it } from "vitest";
import { CaptureError, captureOwnPage, decodeRgba, requestVerdict, toJpeg, type CaptureDeps } from "./studioAgentCapture";

// sharp es dependencia del proyecto; si el entorno local no la tiene instalada, esas pruebas se omiten (corren en CI)
const hasSharp = await import("sharp").then(() => true, () => false);
const publicOnly = async (u: URL) => !/^(10\.|127\.|169\.254\.|192\.168\.|localhost)/.test(u.hostname);
const hosts = new Set(["web.example.com"]);
const verdict = (url: string, method = "GET", main = false) => requestVerdict(new URL(url), method, main, hosts, publicOnly);

describe("ES-049 capturas: qué peticiones deja pasar el navegador", () => {
  it("deja pasar lo propio y los recursos públicos en GET", async () => {
    expect(await verdict("https://web.example.com/a", "GET", true)).toBe("allow");
    expect(await verdict("https://fonts.example.net/f.woff2")).toBe("allow");
    expect(await verdict("data:image/png;base64,AAAA")).toBe("allow");
  });
  it("corta redirecciones fuera de la empresa, http, direcciones privadas y todo lo que no sea lectura", async () => {
    expect(await verdict("https://otra.example.org/", "GET", true)).toBe("block");
    expect(await verdict("http://web.example.com/a")).toBe("block");
    expect(await verdict("https://10.0.0.5/x")).toBe("block");
    expect(await verdict("https://169.254.169.254/latest/meta-data")).toBe("block");
    expect(await verdict("https://web.example.com/api/form", "POST")).toBe("block");
    expect(await verdict("https://track.example.net/c", "POST")).toBe("block");
  });
});

async function fakeBrowser(png: Buffer, status = 200) {
  const log = { closed: 0, contextClosed: 0, interception: false, gotoUrl: "", viewport: null as unknown, clip: null as unknown };
  const page = {
    setViewport: async (v: unknown) => { log.viewport = v; },
    setBypassServiceWorker: async () => {},
    evaluateOnNewDocument: async () => {},
    setRequestInterception: async (v: boolean) => { log.interception = v; },
    on: () => {},
    mainFrame: () => ({}),
    goto: async (u: string) => { log.gotoUrl = u; return { status: () => status }; },
    createCDPSession: async () => ({ send: async (m: string) => (m === "Page.getFrameTree" ? { frameTree: { frame: { id: "f" } } } : m === "Runtime.evaluate" ? { result: { value: 9000 } } : { executionContextId: 1 }), detach: async () => {} }),
    screenshot: async (o: { clip: unknown }) => { log.clip = o.clip; return png; },
  };
  const browser = { createBrowserContext: async () => ({ newPage: async () => page, close: async () => { log.contextClosed++; } }), close: async () => { log.closed++; } };
  return { browser, log };
}

describe("ES-049 capturas: captureOwnPage", () => {
  const dep = (b: unknown, over: Partial<CaptureDeps> = {}): CaptureDeps => ({
    launch: async () => b as never, target: async () => ({ origin: "https://web.example.com", allowedHosts: [] }), resolve: async () => [{ address: "93.184.216.34", family: 4 as const }], now: () => Math.random() * 1e12, ...over,
  });
  it.skipIf(!hasSharp)("navega solo a la web de la empresa, acota el alto, devuelve un JPEG y cierra el navegador", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 390, height: 300, channels: 3, background: "#aa0000" } }).png().toBuffer();
    const { browser, log } = await fakeBrowser(png);
    const r = await captureOwnPage("/servicios", "mobile", dep(browser));
    expect(log.gotoUrl).toBe("https://web.example.com/servicios");
    expect(log.interception).toBe(true);
    expect(log.clip).toEqual({ x: 0, y: 0, width: 390, height: 4000 });
    expect(r.jpeg.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(log.closed).toBe(1);
    expect(log.contextClosed).toBe(1);
  });
  it("falla con mensaje claro si no hay dominio verificado, el dominio es privado o la página no existe, y siempre cierra", async () => {
    const png = Buffer.from("x");
    const sin = await fakeBrowser(png);
    await expect(captureOwnPage("/", "desktop", dep(sin.browser, { target: async () => null, now: () => 1e13 }))).rejects.toThrow(/dominio público/);
    const priv = await fakeBrowser(png);
    await expect(captureOwnPage("/", "desktop", dep(priv.browser, { resolve: async () => [{ address: "10.0.0.9", family: 4 as const }], now: () => 2e13 }))).rejects.toThrow(/dirección pública/);
    expect(priv.log.gotoUrl).toBe("");
    const nf = await fakeBrowser(png, 404);
    await expect(captureOwnPage("/nada", "desktop", dep(nf.browser, { now: () => 3e13 }))).rejects.toThrow(/404/);
    expect(nf.log.closed).toBe(1);
    await expect(captureOwnPage("//evil.example.org/x", "desktop", dep(nf.browser, { now: () => 4e13 }))).rejects.toBeInstanceOf(CaptureError);
  });
  it.skipIf(!hasSharp)("una sola captura a la vez y pausa entre dos seguidas", async () => {
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#00aa00" } }).png().toBuffer();
    const { browser } = await fakeBrowser(png);
    let t = 5e13;
    const d = dep(browser, { now: () => t });
    await captureOwnPage("/", "desktop", d);
    await expect(captureOwnPage("/", "desktop", d)).rejects.toMatchObject({ busy: true });
    t += 6_000;
    await captureOwnPage("/", "desktop", d);
  });
});

describe("ES-049 capturas: imágenes", () => {
  it.skipIf(!hasSharp)("el JPEG cabe en el tope aunque la imagen sea enorme y la decodificación rechaza lo que no es imagen", async () => {
    const sharp = (await import("sharp")).default;
    const noise = Buffer.alloc(1440 * 1500 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
    const png = await sharp(noise, { raw: { width: 1440, height: 1500, channels: 3 } }).png().toBuffer();
    const r = await toJpeg(png);
    expect(r.jpeg.length).toBeLessThanOrEqual(250_000);
    await expect(decodeRgba(Buffer.from("no soy una imagen"))).rejects.toBeInstanceOf(CaptureError);
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).gif().toBuffer();
    await expect(decodeRgba(gif)).rejects.toThrow(/PNG, JPEG o WebP/);
  });
});
