/**
 * «Comprobar cookies»: recorre la web pública de UNA empresa con perfiles de navegador limpios.
 *
 *  - Solo se navega a sus dominios verificados; una redirección a otro dominio se corta y se anota.
 *  - Ninguna petición a direcciones privadas o reservadas; en la propia web solo lecturas (GET).
 *  - Los envíos de datos a proveedores se registran y se cortan.
 *  - Tiempo acotado por página y en total; cada escenario, en un contexto nuevo que se destruye.
 */
import type { Browser, BrowserContext, HTTPRequest, Page } from "puppeteer-core";
import { resolvePublicTarget, systemResolver, type Resolver } from "../hotelIcalFetch";
import { limitResolver } from "../studioRefProxy";
import { AUDIT_LIMITS, AUDIT_SCENARIOS, cookieDays, cookieIntegration, isDataSubmission, requestIntegration, sameSite, type AuditCookie, type AuditReport, type AuditRequest, type AuditScenario, type AuditScenarioId } from "../../shared/cookieAudit";

export interface AuditTarget {
  /** Origen de la web: «https://empresa.example.com» */
  origin: string;
  /** Dominios verificados de la empresa, además del del origen */
  allowedHosts: string[];
}

export interface AuditOptions {
  launch: () => Promise<Browser>;
  resolve?: Resolver;
  settleMs?: number;
  navigationMs?: number;
  totalMs?: number;
  /** Solo para pruebas locales: admite direcciones privadas y http */
  allowPrivate?: boolean;
  now?: () => number;
  onProgress?: (done: number, total: number) => void;
}

const MAX_PAGES = 5;
const MAX_COOKIES = 60;
const MAX_REQUESTS = 80;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runCookieAudit(target: AuditTarget, opts: AuditOptions): Promise<AuditReport> {
  const origin = new URL(target.origin);
  const hosts = new Set([origin.hostname, ...target.allowedHosts].map((h) => h.toLowerCase()));
  const now = opts.now ?? Date.now;
  const startedAt = now();
  const deadline = startedAt + (opts.totalMs ?? 240_000);
  const settle = opts.settleMs ?? 3500;
  const navigation = opts.navigationMs ?? 20_000;
  const resolve = limitResolver(opts.resolve ?? systemResolver, 300);
  const checked = new Map<string, Promise<boolean>>();
  const isPublic = (url: URL) => {
    let p = checked.get(url.hostname);
    if (!p) checked.set(url.hostname, (p = resolvePublicTarget(url, resolve).then(() => true, () => false)));
    return p;
  };

  const browser = await opts.launch();
  const timer = setTimeout(() => void browser.close().catch(() => {}), opts.totalMs ?? 240_000);
  let pages: string[] = ["/", "/cookies"];
  const scenarios: AuditScenario[] = [];
  try {
    for (const [index, def] of Array.from(AUDIT_SCENARIOS.entries())) {
      const scenario: AuditScenario = { id: def.id, status: "medido", notes: [], cookies: [], requests: [] };
      scenarios.push(scenario);
      opts.onProgress?.(index, AUDIT_SCENARIOS.length);
      if (now() > deadline) {
        scenario.status = "incompleto";
        scenario.notes.push("Se agotó el tiempo de la comprobación antes de medir este escenario.");
        continue;
      }
      let context: BrowserContext | null = null;
      try {
        context = await browser.createBrowserContext();
        const page = await context.newPage();
        const log = new Map<string, AuditRequest>();
        const note = (text: string) => {
          if (!scenario.notes.includes(text) && scenario.notes.length < 12) scenario.notes.push(text);
        };
        await watch(page, { hosts, log, note, isPublic, allowPrivate: !!opts.allowPrivate });
        const visit = async (path: string) => {
          // Una página que no carga no es una página sin cookies: el escenario queda a medias
          const failed = (why: string) => {
            if (scenario.status === "medido") scenario.status = "incompleto";
            note(`No se pudo cargar del todo ${path}: ${why}.`);
          };
          try {
            const res = await page.goto(new URL(path, origin).toString(), { waitUntil: "load", timeout: navigation });
            const code = res?.status() ?? 200;
            if (code >= 400) failed(`la web respondió ${code}`);
          } catch (e) {
            failed(e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "error");
          }
          await sleep(settle);
        };
        await visit("/");
        if (index === 0) pages = await publicPages(page, origin, pages);
        await decide(page, def.id, scenario, visit, log, settle);
        for (const path of pages.slice(1)) {
          if (now() > deadline) break;
          await visit(path);
        }
        const cookies = await context.cookies();
        scenario.cookies = cookies
          .map((c): AuditCookie => ({ name: c.name.slice(0, 80), domain: c.domain.slice(0, 120), days: c.session ? null : cookieDays(c.expires ?? -1, now()), thirdParty: !Array.from(hosts).some((h) => sameSite(c.domain, h)), integration: cookieIntegration(c.name) }))
          .sort((a, b) => Number(a.thirdParty) - Number(b.thirdParty) || a.name.localeCompare(b.name))
          .slice(0, MAX_COOKIES);
        scenario.requests = Array.from(log.values()).sort((a, b) => a.host.localeCompare(b.host) || a.path.localeCompare(b.path)).slice(0, MAX_REQUESTS);
        if (log.size > MAX_REQUESTS) note(`Hay más peticiones a terceros de las que se muestran (${log.size}).`);
      } catch (e) {
        scenario.status = "incompleto";
        scenario.notes.push(`No se pudo medir: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : "error"}.`);
      } finally {
        await context?.close().catch(() => {});
      }
    }
  } finally {
    clearTimeout(timer);
    await browser.close().catch(() => {});
  }
  return { host: origin.hostname, startedAt, finishedAt: now(), pages, scenarios, limits: AUDIT_LIMITS };
}

interface Watch {
  hosts: Set<string>;
  log: Map<string, AuditRequest>;
  note: (text: string) => void;
  isPublic: (url: URL) => Promise<boolean>;
  allowPrivate: boolean;
}

async function watch(page: Page, w: Watch): Promise<void> {
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on("request", (req: HTTPRequest) => void handle(page, req, w).catch(() => req.abort().catch(() => {})));
}

async function handle(page: Page, req: HTTPRequest, w: Watch): Promise<unknown> {
  const url = new URL(req.url());
  if (url.protocol === "data:" || url.protocol === "blob:") return req.continue();
  const host = url.hostname.toLowerCase();
  const own = w.hosts.has(host);
  if (req.isNavigationRequest() && req.frame() === page.mainFrame() && !own) {
    w.note(`Una redirección llevaba fuera de los dominios de la empresa (${host}) y no se siguió.`);
    return req.abort();
  }
  if (!w.allowPrivate && (url.protocol !== "https:" || !(await w.isPublic(url)))) {
    w.note(`No se permitió una petición a ${host} (dirección no pública o sin https).`);
    return req.abort();
  }
  const blocked = isDataSubmission(host, url.pathname);
  if (!own || blocked) {
    const path = `/${url.pathname.split("/")[1] ?? ""}`.slice(0, 40);
    const key = `${host}${path}`;
    const entry = w.log.get(key) ?? { host, path: own ? url.pathname.slice(0, 40) : path, integration: requestIntegration(host, url.pathname), count: 0, blocked };
    entry.count++;
    w.log.set(key, entry);
  }
  if (blocked) return req.abort();
  if (own && !["GET", "HEAD", "OPTIONS"].includes(req.method())) return req.abort();
  return req.continue();
}

/** Portada, política de cookies y hasta tres páginas más del mapa del sitio. */
async function publicPages(page: Page, origin: URL, base: string[]): Promise<string[]> {
  try {
    const xml = await page.evaluate(async () => (await fetch("/sitemap.xml")).text());
    const found = Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g), (m) => {
      try {
        return new URL(m[1], origin).pathname;
      } catch {
        return "/";
      }
    });
    return Array.from(new Set([...base, ...found])).slice(0, MAX_PAGES);
  } catch {
    return base;
  }
}

/** Pulsa en el aviso de la propia web lo que corresponde a cada escenario. */
async function press(page: Page, action: "reject" | "accept" | "save" | "configure" | "settings"): Promise<boolean> {
  const done = await page.evaluate((action) => {
    const text: Record<string, RegExp> = { reject: /^(Rechazar|Ablehnen|Reject|Entendido|Verstanden|Understood)$/, accept: /^(Aceptar todas|Alle akzeptieren|Accept all)$/, save: /^(Guardar preferencias|Auswahl speichern|Save preferences)$/, configure: /^(Configurar|Einstellen|Settings)$/, settings: /^(Configurar cookies|Cookie-Einstellungen|Cookie settings)$/ };
    const scope: ParentNode = action === "settings" ? document : (document.querySelector("[data-cookie-banner]") ?? document.createElement("div"));
    const button = Array.from(scope.querySelectorAll("button")).find((b) => text[action].test((b.textContent ?? "").trim()));
    button?.click();
    return !!button;
  }, action);
  await sleep(400);
  return done;
}

async function chooseOnly(page: Page, category: "analytics" | "marketing"): Promise<"ok" | "sin-categoria" | "sin-aviso"> {
  if (!(await page.$("[data-cookie-banner]"))) return "sin-aviso";
  if (!(await page.$("[data-cookie-banner] button[aria-label*='ookie']"))) await press(page, "configure");
  const found = await page.evaluate((category) => {
    const label = category === "analytics" ? /anal[íi]tic|analy/i : /marketing/i;
    let ok = false;
    for (const s of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-cookie-banner] button[aria-label*='ookie']"))) {
      const mine = label.test(s.getAttribute("aria-label") ?? "");
      const on = /^(Desactivar|Disable)|deaktivieren/.test(s.getAttribute("aria-label") ?? "");
      if (mine) ok = true;
      if (mine !== on) s.click();
    }
    return ok;
  }, category);
  if (!found) return "sin-categoria";
  await sleep(300);
  return (await press(page, "save")) ? "ok" : "sin-aviso";
}

async function decide(page: Page, id: AuditScenarioId, scenario: AuditScenario, visit: (p: string) => Promise<void>, log: Map<string, AuditRequest>, settle: number): Promise<void> {
  if (id === "antes") return;
  const missing = () => {
    scenario.status = "incompleto";
    scenario.notes.push("No se encontró el aviso de cookies en la portada: no se pudo elegir.");
  };
  if (id === "rechazar") {
    if (!(await press(page, "reject"))) return missing();
  } else if (id === "analitica" || id === "publicidad") {
    const r = await chooseOnly(page, id === "analitica" ? "analytics" : "marketing");
    if (r === "sin-aviso") return missing();
    if (r === "sin-categoria") {
      scenario.status = "no-aplica";
      scenario.notes.push(`La web no ofrece la categoría de ${id === "analitica" ? "analítica" : "publicidad"}: no tiene nada que aceptar en ella.`);
      return;
    }
  } else {
    if (!(await press(page, "accept"))) {
      if (!(await press(page, "reject"))) return missing();
      scenario.status = "no-aplica";
      scenario.notes.push("La web no tiene categorías opcionales: no hay permiso que retirar.");
      return;
    }
    await visit("/");
    if (!(await press(page, "settings")) || !(await press(page, "reject"))) {
      scenario.status = "incompleto";
      scenario.notes.push("La web no ofrece «Configurar cookies»: el visitante no puede retirar el permiso.");
      return;
    }
    await sleep(settle);
    // Desde aquí solo cuenta lo que ocurre DESPUÉS de retirar
    log.clear();
    scenario.notes.push("Se aceptó todo, se visitó la portada y se retiró. Las peticiones son las posteriores a la retirada.");
  }
  await sleep(500);
  await visit("/");
}
