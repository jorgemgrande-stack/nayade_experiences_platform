import dgram from "node:dgram";
import { existsSync } from "node:fs";
import net from "node:net";
import { describe, expect, it } from "vitest";
import { isolationArgs, launchGuardedBrowser, OWN_CAPTURE_PROXY_LIMITS, PAGE_BLOCK_SCRIPT } from "./guardedBrowser";
import type { IsolatedLaunchOptions } from "./pdfGenerator";

const portOf = (args: string[]) => Number(/:(\d+)$/.exec(args[0])?.[1]);
const listening = (port: number) => new Promise<boolean>((r) => { const s = net.connect({ host: "127.0.0.1", port }, () => { s.destroy(); r(true); }); s.on("error", () => r(false)); });

function fakeBrowser() {
  const log: { closed: number; target?: (t: unknown) => void } = { closed: 0 };
  const browser = { close: async () => { log.closed++; }, once: () => {}, on: (_e: string, h: (t: unknown) => void) => { log.target = h; } };
  return { browser, log };
}

describe("navegador con salida controlada", () => {
  it("lanza con todo el tráfico por su proxy, sin exigir sandbox, y cerrar el navegador cierra el proxy", async () => {
    const f = fakeBrowser();
    let args: string[] = [];
    let opts: IsolatedLaunchOptions = {};
    const b = await launchGuardedBrowser(OWN_CAPTURE_PROXY_LIMITS, { launch: async (a, o) => { args = a; opts = o; return f.browser as never; } });
    const port = portOf(args);
    expect(args).toEqual(isolationArgs(port));
    expect(opts.sandbox).toBe(false);
    expect(await listening(port)).toBe(true);
    await b.close();
    expect(f.log.closed).toBe(1);
    expect(await listening(port)).toBe(false);
  });
  it("si el navegador no arranca, el proxy no queda abierto", async () => {
    let port = 0;
    await expect(launchGuardedBrowser({}, { launch: async (a) => { port = portOf(a); throw new Error("no arranca"); } })).rejects.toThrow(/no arranca/);
    expect(await listening(port)).toBe(false);
  });
  it("cierra las ventanas abiertas por una página y respeta las propias", async () => {
    const f = fakeBrowser();
    const b = await launchGuardedBrowser({}, { launch: async () => f.browser as never });
    let closed = 0;
    const target = (opener: unknown) => ({ type: () => "page", opener: () => opener, page: async () => ({ close: async () => { closed++; } }) });
    f.log.target?.(target(undefined));
    f.log.target?.(target({}));
    await new Promise((r) => setTimeout(r, 0));
    expect(closed).toBe(1);
    await b.close();
  });
});

const hasChromium = ["/usr/bin/chromium-browser", "/usr/bin/chromium", "/usr/bin/google-chrome", "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].some((p) => existsSync(p));

describe.skipIf(!hasChromium)("navegador con salida controlada (Chromium real, sin salir a internet)", () => {
  const listen = (s: net.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as net.AddressInfo).port)));

  it("no alcanza la máquina local y los sitios públicos salen solo por el proxy hacia la dirección validada", async () => {
    let tcp = 0, udp = 0;
    const local = net.createServer((s) => { tcp++; s.destroy(); });
    const tcpPort = await listen(local);
    const datagrams = dgram.createSocket("udp4");
    datagrams.on("message", () => udp++);
    await new Promise<void>((r) => datagrams.bind(0, "127.0.0.1", () => r()));
    const first: number[] = [];
    const site = net.createServer((s) => { s.on("error", () => {}); s.once("data", (d) => { first.push(d[0]); s.destroy(); }); });
    const sitePort = await listen(site);
    const dialed: string[] = [];
    const browser = await launchGuardedBrowser(OWN_CAPTURE_PROXY_LIMITS, {
      resolve: async () => [{ address: "93.184.216.34", family: 4 as const }],
      connect: (a) => { dialed.push(a.address); return net.connect({ host: "127.0.0.1", port: sitePort }); },
    });
    try {
      const page = await (await browser.createBrowserContext()).newPage();
      const probe = `<script>
        for (const u of ["http://127.0.0.1:${tcpPort}/a", "http://localhost:${tcpPort}/b", "https://127.0.0.1:${tcpPort}/c"]) { fetch(u).catch(() => {}); new Image().src = u; }
        try { new WebSocket("ws://127.0.0.1:${tcpPort}/w"); } catch {}
        try { const p = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${datagrams.address().port}" }] }); p.createDataChannel("d"); p.createOffer().then((o) => p.setLocalDescription(o)); } catch {}
      </script>`;
      await page.goto(`data:text/html,${encodeURIComponent(probe)}`);
      // El bloqueo de APIs se aplica de verdad en el documento
      const blocked = await (await browser.createBrowserContext()).newPage();
      await blocked.evaluateOnNewDocument(PAGE_BLOCK_SCRIPT);
      await blocked.goto(`data:text/html,${encodeURIComponent('<script type="speculationrules">{}</script><p>x</p>')}`);
      expect(await blocked.evaluate("[typeof Worker, typeof WebSocket, typeof RTCPeerConnection, window.open('about:blank'), document.scripts.length]")).toEqual(["undefined", "undefined", "undefined", null, 0]);
      await new Promise((r) => setTimeout(r, 1_500));
      await page.goto("https://web.example.com/", { timeout: 15_000 }).catch(() => {});
      expect([tcp, udp]).toEqual([0, 0]);
      expect(dialed.length).toBeGreaterThan(0);
      expect(dialed.every((a) => a === "93.184.216.34")).toBe(true);
      expect(first).toContain(0x16); // saludo TLS: el navegador llegó al destino a través del túnel
    } finally {
      await browser.close();
      local.close();
      site.close();
      datagrams.close();
    }
  }, 90_000);
});
