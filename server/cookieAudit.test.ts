/** «Comprobar cookies»: clasificación, destinos admitidos, envíos cortados, turno por empresa y tamaño del informe. */
import { describe, expect, it } from "vitest";
import { cookieDays, cookieIntegration, isDataSubmission, requestIntegration, sameSite, type AuditReport } from "../shared/cookieAudit";
import { fitReport } from "./cookieAudit/service";
import { runCookieAudit } from "./cookieAudit/runner";

describe("reconocimiento", () => {
  it("asocia peticiones y cookies a su integración, o a ninguna", () => {
    expect(requestIntegration("region1.google-analytics.com", "/g/collect")).toBe("Google Analytics");
    expect(requestIntegration("connect.facebook.net", "/en_US/fbevents.js")).toBe("Meta");
    expect(requestIntegration("www.google.com", "/maps/d/embed")).toBe("Google Maps");
    expect(requestIntegration("player.vimeo.com", "/video/1")).toBe("Vimeo");
    expect(requestIntegration("desconocido.example", "/x")).toBeNull();
    expect(cookieIntegration("_ga_ABC")).toBe("Google Analytics");
    expect(cookieIntegration("_fbp")).toBe("Meta");
    expect(cookieIntegration("carrito")).toBeNull();
  });
  it("corta los envíos de datos, no la descarga de los programas", () => {
    expect(isDataSubmission("region1.google-analytics.com", "/g/collect")).toBe(true);
    expect(isDataSubmission("www.facebook.com", "/tr/")).toBe(true);
    expect(isDataSubmission("empresa.example", "/api/meta-capi")).toBe(true);
    expect(isDataSubmission("www.googletagmanager.com", "/gtag/js")).toBe(false);
    expect(isDataSubmission("connect.facebook.net", "/en_US/fbevents.js")).toBe(false);
  });
  it("distingue cookies propias y mide la duración", () => {
    expect(sameSite(".app.example.com", "empresa.app.example.com")).toBe(true);
    expect(sameSite(".vimeo.com", "empresa.app.example.com")).toBe(false);
    expect(sameSite("otraexample.com", "example.com")).toBe(false);
    expect(cookieDays(-1, 0)).toBeNull();
    expect(cookieDays(86_400 * 2, 0)).toBe(2);
  });
});

describe("destinos", () => {
  type Handler = (req: unknown) => void;
  /** Navegador simulado: al cargar la portada pide las direcciones dadas y anota qué pasa con cada una. */
  function fakeBrowser(urls: Array<{ url: string; nav?: boolean; method?: string }>, seen: Record<string, "pasa" | "cortada">) {
    let handler: Handler = () => {};
    const main = {};
    const page = {
      setBypassServiceWorker: async () => {},
      setRequestInterception: async () => {},
      on: (_: string, h: Handler) => (handler = h),
      goto: async () => {
        for (const u of urls) handler({ url: () => u.url, isNavigationRequest: () => !!u.nav, frame: () => main, method: () => u.method ?? "GET", continue: async () => (seen[u.url] = "pasa"), abort: async () => (seen[u.url] = "cortada") });
        await new Promise((r) => setTimeout(r, 5));
      },
      mainFrame: () => main,
      evaluate: async () => "",
      $: async () => null,
    };
    return async () => ({ createBrowserContext: async () => ({ newPage: async () => page, cookies: async () => [], close: async () => {} }), close: async () => {} }) as never;
  }

  it("ni otra web por redirección, ni direcciones privadas o sin https, ni escrituras en la propia", async () => {
    const seen: Record<string, "pasa" | "cortada"> = {};
    const report = await runCookieAudit(
      { origin: "https://empresa.example.com", allowedHosts: ["www.empresa.es"] },
      {
        settleMs: 0,
        resolve: async (host) => [{ address: host === "interno.example.com" ? "10.0.0.5" : "93.184.216.34", family: 4 }],
        launch: fakeBrowser(
          [
            { url: "https://empresa.example.com/", nav: true },
            { url: "https://www.empresa.es/", nav: true },
            { url: "https://ajena.example.org/", nav: true },
            { url: "https://interno.example.com/secreto" },
            { url: "http://cdn.example.net/x.js" },
            { url: "https://169.254.169.254/latest" },
            { url: "https://empresa.example.com/api/trpc/public.submitLead", method: "POST" },
            { url: "https://cdn.example.net/y.js?usuario=1" },
          ],
          seen,
        ),
      },
    );
    expect(seen).toEqual({
      "https://empresa.example.com/": "pasa",
      "https://www.empresa.es/": "pasa",
      "https://ajena.example.org/": "cortada",
      "https://interno.example.com/secreto": "cortada",
      "http://cdn.example.net/x.js": "cortada",
      "https://169.254.169.254/latest": "cortada",
      "https://empresa.example.com/api/trpc/public.submitLead": "cortada",
      "https://cdn.example.net/y.js?usuario=1": "pasa",
    });
    const first = report.scenarios[0];
    expect(first.requests.map((r) => r.host + r.path)).toEqual(["cdn.example.net/y.js"]);
    expect(first.notes.join(" ")).toMatch(/fuera de los dominios/);
    // Sin aviso en la portada no se inventa un resultado
    expect(report.scenarios.slice(1).every((s) => s.status === "incompleto")).toBe(true);
  }, 30_000);
});

describe("una web que no carga", () => {
  it.each([
    ["no responde", async () => Promise.reject(new Error("net::ERR_NAME_NOT_RESOLVED"))],
    ["responde con error", async () => ({ status: () => 503 })],
  ])("si %s, ningún escenario se da por medido", async (_, goto) => {
    const page = { setBypassServiceWorker: async () => {}, setRequestInterception: async () => {}, on: () => {}, goto, evaluate: async () => "", $: async () => null };
    const launch = async () => ({ createBrowserContext: async () => ({ newPage: async () => page, cookies: async () => [], close: async () => {} }), close: async () => {} }) as never;
    const report = await runCookieAudit({ origin: "https://empresa.example.com", allowedHosts: [] }, { settleMs: 0, launch });
    expect(report.scenarios.map((s) => s.status)).toEqual(Array(5).fill("incompleto"));
  }, 30_000);
});

describe("tamaño del informe", () => {
  it("cabe en un ajuste aunque haya muchísimas peticiones", () => {
    const requests = Array.from({ length: 80 }, (_, i) => ({ host: `h${i}.${"x".repeat(100)}.com`, path: "/a", integration: null, count: 1, blocked: false }));
    const report: AuditReport = { host: "e.com", startedAt: 1, finishedAt: 2, pages: ["/"], limits: [], scenarios: ["antes", "rechazar", "analitica", "publicidad", "retirar"].map((id) => ({ id: id as "antes", status: "medido" as const, notes: [], cookies: [], requests })) };
    expect(fitReport(report).length).toBeLessThanOrEqual(60_000);
  });
});
