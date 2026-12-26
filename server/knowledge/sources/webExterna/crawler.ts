/**
 * Lectura controlada de páginas: robots.txt, exclusiones, límites y descubrimiento (enlaces de la propia web y sitemap).
 * No escribe nada. Toda la red pasa por `SafeFetcher` (SSRF) y por el cliente HTTP inyectado.
 */
import { assertAllowedUrl, UrlRejected } from "./ssrf";
import { RequestBudgetExceeded, SafeFetcher } from "./fetcher";
import { ALLOW_ALL, DENY_ALL, parseRobots, type RobotsRules } from "./robots";
import { canonicalPageUrl, extractPage, pathExclusion } from "./extract";
import { resolveLinks } from "./html";
import type { ExclusionReason, PageResult } from "./types";
import { WEB_LIMITS } from "./types";

export interface CrawlContext {
  fetcher: SafeFetcher;
  hosts: readonly string[];
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  robots: Map<string, RobotsRules>;
}

export async function robotsFor(ctx: CrawlContext, host: string): Promise<RobotsRules> {
  const hit = ctx.robots.get(host);
  if (hit) return hit;
  let rules: RobotsRules;
  try {
    const r = await ctx.fetcher.get(`https://${host}/robots.txt`, "text/plain,*/*;q=0.5");
    if (r.status >= 200 && r.status < 300) rules = parseRobots(r.body.toString("utf8"));
    else if (r.status >= 400 && r.status < 500) rules = ALLOW_ALL; // sin robots.txt: sin restricciones declaradas
    else rules = DENY_ALL; // 5xx: no se puede saber lo que se permite → no se lee nada
  } catch (e) {
    if (e instanceof RequestBudgetExceeded) throw e;
    rules = DENY_ALL; // fallo de red, redirección ajena o DNS no público: se prefiere no leer
  }
  ctx.robots.set(host, rules);
  return rules;
}

const fail = (url: string, depth: number, reason: ExclusionReason, now: number): PageResult => ({ url, depth, status: "excluded", reason, title: "", lang: null, text: "", chars: 0, hash: "", redactions: 0, suspiciousLines: 0, fetchedAt: now });

/** Lee y analiza UNA página (con todas las comprobaciones). Devuelve además los enlaces internos para el descubrimiento. */
export async function readPage(ctx: CrawlContext, raw: string | URL, depth: number): Promise<{ page: PageResult; links: URL[] }> {
  const now = ctx.now();
  let url: URL;
  try { url = assertAllowedUrl(raw, ctx.hosts); } catch (e) {
    const code = e instanceof UrlRejected ? e.code : "invalid_url";
    return { page: fail(String(raw), depth, code === "blocked_address" || code === "dns_failed" ? "blocked_address" : "off_domain", now), links: [] };
  }
  const key = canonicalPageUrl(url);
  const pre = key.length > 250 ? "limit" : pathExclusion(url);
  if (pre) return { page: fail(key, depth, pre, now), links: [] };
  const rules = await robotsFor(ctx, url.hostname);
  if (!rules.allows(url.pathname)) return { page: fail(key, depth, "robots", now), links: [] };
  if (rules.crawlDelaySec && rules.crawlDelaySec * 1000 > WEB_LIMITS.requestDelayMs) await ctx.sleep(Math.min(5000, rules.crawlDelaySec * 1000) - WEB_LIMITS.requestDelayMs);

  let res;
  try { res = await ctx.fetcher.get(url); } catch (e) {
    if (e instanceof RequestBudgetExceeded) throw e;
    if (e instanceof UrlRejected) return { page: fail(key, depth, e.code === "blocked_address" || e.code === "dns_failed" ? "blocked_address" : "redirect_off_domain", now), links: [] };
    return { page: fail(key, depth, "fetch_error", now), links: [] };
  }
  const final = res.finalUrl;
  if (res.redirects > 0) {
    // La redirección acabó en otra ruta del dominio autorizado: se vuelven a aplicar las exclusiones y robots a ese destino.
    const p2 = pathExclusion(final);
    if (p2) return { page: fail(key, depth, p2, now), links: [] };
    const r2 = await robotsFor(ctx, final.hostname);
    if (!r2.allows(final.pathname)) return { page: fail(key, depth, "robots", now), links: [] };
  }
  if (res.status === 404 || res.status === 410) return { page: fail(key, depth, "not_found", now), links: [] };
  if (res.status < 200 || res.status >= 300) return { page: fail(key, depth, "http_error", now), links: [] };
  if (res.truncated) return { page: fail(key, depth, "too_large", now), links: [] };
  if (!/^(text\/html|application\/xhtml\+xml)/i.test(res.headers["content-type"] ?? "")) return { page: fail(key, depth, "not_html", now), links: [] };
  const { page, parsed } = extractPage({ url: final, depth, html: res.body.toString("utf8"), headers: res.headers, now });
  const links = page.reason === "noindex" ? [] : resolveLinks(parsed.links, final);
  // La referencia de la entrada es la URL pedida (estable aunque la web redirija), salvo que ya sea otra página distinta.
  return { page: { ...page, url: key }, links };
}

const LOC = /<loc>\s*([^<\s]{1,500})\s*<\/loc>/gi;
/** URLs de sitemap.xml permitidas (hasta 3 ficheros y WEB_LIMITS.maxSitemapUrls direcciones). Los fallos se ignoran. */
export async function sitemapUrls(ctx: CrawlContext, candidates: string[]): Promise<URL[]> {
  const out: URL[] = [];
  const queue = candidates.slice(0, 3);
  let files = 0;
  while (queue.length && files < 3 && out.length < WEB_LIMITS.maxSitemapUrls) {
    const sm = queue.shift()!;
    files++;
    let u: URL;
    try { u = assertAllowedUrl(sm, ctx.hosts); } catch { continue; }
    if (!(await robotsFor(ctx, u.hostname)).allows(u.pathname)) continue;
    try {
      const r = await ctx.fetcher.get(u, "application/xml,text/xml,*/*;q=0.5");
      if (r.status < 200 || r.status >= 300 || r.truncated) continue;
      const xml = r.body.toString("utf8");
      let m: RegExpExecArray | null;
      const re = new RegExp(LOC.source, "gi");
      while ((m = re.exec(xml)) && out.length < WEB_LIMITS.maxSitemapUrls) {
        try {
          const loc = assertAllowedUrl(m[1].replace(/&amp;/g, "&"), ctx.hosts);
          if (/\.xml$/i.test(loc.pathname)) queue.push(loc.href); else out.push(loc);
        } catch { /* fuera del dominio autorizado: se ignora */ }
      }
    } catch (e) { if (e instanceof RequestBudgetExceeded) throw e; }
  }
  return out;
}

export interface CrawlResult { pages: PageResult[]; stoppedBy: "done" | "page_limit" | "request_limit" }

/** Descubre y lee páginas desde la portada (anchura primero) respetando páginas, profundidad y peticiones. */
export async function crawl(ctx: CrawlContext, opts: { domain: string; maxPages: number; maxDepth: number }): Promise<CrawlResult> {
  const pages: PageResult[] = [];
  const seen = new Set<string>();
  const hashes = new Set<string>();
  const queue: Array<{ url: URL; depth: number }> = [];
  const enqueue = (u: URL, depth: number) => {
    let url: URL;
    try { url = assertAllowedUrl(u, ctx.hosts); } catch { return; }
    const k = canonicalPageUrl(url);
    if (seen.has(k)) return;
    seen.add(k);
    queue.push({ url, depth });
  };
  let stoppedBy: CrawlResult["stoppedBy"] = "done";
  let ok = 0;
  try {
    enqueue(new URL(`https://${opts.domain}/`), 0);
    const rules = await robotsFor(ctx, opts.domain);
    for (const u of await sitemapUrls(ctx, rules.sitemaps.length ? rules.sitemaps : [`https://${opts.domain}/sitemap.xml`])) enqueue(u, 1);
    while (queue.length) {
      if (ok >= opts.maxPages) { stoppedBy = "page_limit"; break; }
      const { url, depth } = queue.shift()!;
      const { page, links } = await readPage(ctx, url, depth);
      if (page.status === "ok") {
        if (hashes.has(page.hash)) { pages.push({ ...page, status: "excluded", reason: "duplicate", text: "", chars: 0 }); continue; }
        hashes.add(page.hash);
        ok++;
      }
      if (pages.length < 300) pages.push(page);
      if (page.status === "ok" && depth < opts.maxDepth) for (const l of links) enqueue(l, depth + 1);
    }
  } catch (e) {
    if (!(e instanceof RequestBudgetExceeded)) throw e;
    stoppedBy = "request_limit";
  }
  return { pages, stoppedBy };
}
