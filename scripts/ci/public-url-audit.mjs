#!/usr/bin/env node
/**
 * Auditoría de URLs PÚBLICAS con Playwright (sin login, sin datos privados). Solo dominios permitidos.
 * Entorno: URLS (una por línea o separadas por coma), ALLOW (dominios extra, coma), WIDTHS (360,390,768,1366,1440,1920),
 *          OUT_DIR (ci-out), STRICT=true (sale con error si hay defectos).
 * Por URL y ancho mide (mismos criterios que Admin 2.0): desborde horizontal, texto <12px, contenido recortado,
 * errores de consola/página, respuestas 4xx/5xx, imágenes rotas; y SEO básico: title, meta description, h1 único, lang, canonical.
 * Solo permite https en *.bigelephant.es (y los dominios de ALLOW); ALLOW_LECTURA añade dominios de SOLO LECTURA (GET de imagen, estilos, fuentes); CAPTURAS=true guarda una captura de cada URL y ancho. Solo permite https en *.bigelephant.es (y los dominios de ALLOW); cualquier otra petición del navegador se aborta.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.env.OUT_DIR ?? "ci-out");
const WIDTHS = (process.env.WIDTHS ?? "360,390,768,1366,1440,1920").split(/[\s,]+/).filter(Boolean).map(Number);
const URLS = (process.env.URLS ?? "").split(/[\s,]+/).filter(Boolean);
const EXTRA = (process.env.ALLOW ?? "").split(/[\s,]+/).filter(Boolean).map((d) => d.toLowerCase());
const STRICT = process.env.STRICT === "true";
// Dominios de SOLO LECTURA (GET de imágenes, estilos, fuentes y vídeo); nunca escritura ni formularios
const READ = (process.env.ALLOW_LECTURA ?? "").split(/[\s,]+/).filter(Boolean).map((d) => d.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""));
const readHost = (h) => READ.some((d) => h.toLowerCase() === d || h.toLowerCase().endsWith("." + d));
const ALL_SHOTS = process.env.CAPTURAS === "true";
let allShots = 0;
const MAX_SHOTS = 25;
fs.mkdirSync(path.join(OUT, "screens"), { recursive: true });

const allowedHost = (h) => { h = h.toLowerCase(); return h === "bigelephant.es" || h.endsWith(".bigelephant.es") || EXTRA.some((d) => h === d || h.endsWith("." + d)); };
const rejected = [];
const targets = [];
for (const u of URLS) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || !allowedHost(x.hostname) || x.username || x.password) { rejected.push(`${u} (dominio o protocolo no permitido)`); continue; }
    targets.push(x.href);
  } catch { rejected.push(`${u} (no es una URL)`); }
}
if (!targets.length) { console.error("Ninguna URL permitida. Rechazadas:", rejected.join("; ")); process.exit(2); }
if (targets.length > 60) { console.error("Máximo 60 URLs por ejecución."); process.exit(2); }

function measureInPage() {
  const de = document.documentElement;
  const hiddenDeep = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0 || n.hidden || n.getAttribute("aria-hidden") === "true" || (n.tagName === "DETAILS" && !n.open && n !== el)) return true;
      if (n.id && document.querySelector(`[aria-expanded="false"][aria-controls="${CSS.escape(n.id)}"]`)) return true;
      if (n.matches?.('[data-state="closed"]')) return true;
    }
    const r = el.getBoundingClientRect();
    return r.right <= 0 || r.left >= window.innerWidth;
  };
  const small = []; let nSmall = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode; const t = n.textContent.trim(); if (!t) continue;
    const el = n.parentElement; if (!el || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName) || el.closest(".sr-only")) continue;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (cs.visibility === "hidden" || cs.display === "none" || r.width === 0 || r.height === 0) continue;
    if (parseFloat(cs.fontSize) < 12) { nSmall++; if (small.length < 6) small.push(`${el.tagName}:${t.slice(0, 40)}@${cs.fontSize}`); }
  }
  const inner = [];
  for (const e of document.querySelectorAll("body *")) {
    const c = getComputedStyle(e); const r = e.getBoundingClientRect();
    if (!r.width || !r.height || c.visibility === "hidden" || c.display === "none") continue;
    // line-clamp es un recorte intencionado (no cuenta) y los menús/desplegables cerrados no se ven (tampoco)
    if (c.webkitLineClamp && c.webkitLineClamp !== "none") continue;
    const clips = /hidden|clip/.test(c.overflowX + c.overflowY) || c.textOverflow === "ellipsis";
    const txt = (e.textContent || "").trim();
    if (!clips || !txt || e.closest(".sr-only") || hiddenDeep(e)) continue;
    const dv = e.scrollHeight - e.clientHeight, dh = e.scrollWidth - e.clientWidth;
    if (dv > 1 || dh > 1) inner.push({ el: (e.tagName + "." + String(e.className).split(" ").slice(0, 3).join(".")).slice(0, 70), dv, dh, text: txt.slice(0, 70) });
  }
  const broken = [];
  for (const i of document.images) { const r = i.getBoundingClientRect(); if (i.complete && i.naturalWidth === 0 && i.currentSrc && r.width > 0 && !hiddenDeep(i)) broken.push(i.currentSrc.slice(0, 120)); }
  const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute("content")?.trim() ?? "";
  return {
    overflowX: de.scrollWidth - de.clientWidth, nSmall, small, inner: inner.length, innerSample: inner.slice(0, 5), broken,
    blank: (document.body.innerText || "").trim().length < 20,
    seo: { title: document.title.trim(), description: meta("description"), h1: [...document.querySelectorAll("h1")].map((h) => h.textContent.trim().slice(0, 80)), lang: de.lang || "", canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "", robots: meta("robots") },
  };
}

const browser = await chromium.launch();
const results = [];
let blocked = 0, shots = 0;
const combos = targets.flatMap((u) => WIDTHS.map((w) => [u, w]));
const run = async ([url, w]) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, serviceWorkers: "block" });
  const blockedImgs = [];
  await ctx.route("**/*", (route) => {
    const u = route.request().url();
    let ok = false; try { const x = new URL(u); ok = ["data:", "blob:", "about:"].includes(x.protocol) || (x.protocol === "https:" && (allowedHost(x.hostname) || (readHost(x.hostname) && route.request().method() === "GET" && ["image", "stylesheet", "font", "media"].includes(route.request().resourceType())))); } catch { ok = true; }
    if (ok) return route.continue();
    blocked++; if (route.request().resourceType() === "image") blockedImgs.push(u.slice(0, 100));
    return route.abort("blockedbyclient");
  });
  const page = await ctx.newPage();
  const errs = [], net = [];
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_BLOCKED_BY_CLIENT/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => errs.push("PAGEERR " + String(e).slice(0, 200)));
  page.on("response", (rs) => { if (rs.status() >= 400) net.push(rs.status() + " " + rs.url().slice(0, 110)); });
  let status = 0, navErr = null;
  try {
    const r = await page.goto(url, { waitUntil: "load", timeout: 45000 }); status = r?.status() ?? 0;
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } window.scrollTo(0, 0); });
    await page.waitForTimeout(500);
  } catch (e) { navErr = "NAV " + String(e).slice(0, 120); }
  let m;
  try { m = await page.evaluate(measureInPage); } catch (e) { m = { fatal: String(e).slice(0, 120), overflowX: 0, nSmall: 0, inner: 0, innerSample: [], small: [], broken: [], seo: {} }; }
  const defects = [];
  if (navErr) defects.push(navErr);
  if (status >= 400) defects.push(`HTTP ${status}`);
  if (m.fatal) defects.push("medición fallida");
  if (m.overflowX > 1) defects.push(`desborde horizontal ${m.overflowX}px`);
  if (m.nSmall > 0) defects.push(`${m.nSmall} textos <12px`);
  if (m.inner > 0) defects.push(`${m.inner} elementos con contenido recortado`);
  // Las imágenes cuyo dominio bloquea la política de la auditoría no cuentan como rotas (se indican aparte)
  const policyBlocked = (m.broken ?? []).filter((u) => { try { const h = new URL(u).hostname; return !allowedHost(h) && !readHost(h); } catch { return false; } });
  m.broken = (m.broken ?? []).filter((u) => !policyBlocked.includes(u));
  if (m.broken?.length) defects.push(`${m.broken.length} imágenes rotas`);
  if ([...new Set(errs)].length) defects.push(`${[...new Set(errs)].length} errores de consola/página`);
  if (net.some((x) => /^[45]/.test(x))) defects.push(`${net.filter((x) => /^[45]/.test(x)).length} respuestas 4xx/5xx`);
  if (m.blank) defects.push("página en blanco");
  const seo = [];
  if (!m.seo.title) seo.push("sin <title>"); else if (m.seo.title.length > 70) seo.push(`title largo (${m.seo.title.length})`);
  if (!m.seo.description) seo.push("sin meta description"); else if (m.seo.description.length > 170) seo.push(`description larga (${m.seo.description.length})`);
  if (m.seo.h1?.length !== 1) seo.push(`${m.seo.h1?.length ?? 0} h1 (debe haber uno)`);
  if (!m.seo.lang) seo.push("sin lang en <html>");
  let shot = null;
  if (ALL_SHOTS && allShots < 500) {
    const f = `screens/all/${new URL(url).hostname.split(".")[0]}${new URL(url).pathname.replace(/[^a-z0-9]+/gi, "_").slice(0, 50)}-${w}.jpg`;
    fs.mkdirSync(path.join(OUT, "screens", "all"), { recursive: true });
    await page.screenshot({ path: path.join(OUT, f), type: "jpeg", quality: 60 }).then(() => { allShots++; }).catch(() => {});
  }
  if (defects.length && shots < MAX_SHOTS) {
    shot = `screens/${new URL(url).pathname.replace(/[^a-z0-9]+/gi, "_").slice(0, 50)}-${w}.png`;
    await page.screenshot({ path: path.join(OUT, shot) }).catch(() => { shot = null; });
    if (shot) shots++;
  }
  results.push({ url, w, status, verdict: defects.length ? "FAIL" : "OK", defects, seoIssues: seo, seo: m.seo, small: m.small, innerSample: m.innerSample, broken: m.broken, errs: [...new Set(errs)].slice(0, 4), net: [...new Set(net)].slice(0, 4), externalImagesBlocked: blockedImgs.length, imagesBlockedByPolicy: policyBlocked.length, shot });
  console.log(`${defects.length ? "FAIL" : "ok  "} ${w} ${url}${defects.length ? " — " + defects.join("; ") : ""}${seo.length ? " [SEO: " + seo.join("; ") + "]" : ""}`);
  await ctx.close();
};
const queue = [...combos];
await Promise.all(Array.from({ length: 2 }, async () => { while (queue.length) await run(queue.shift()); }));
await browser.close();

results.sort((a, b) => a.url.localeCompare(b.url) || a.w - b.w);
fs.writeFileSync(path.join(OUT, "public-url-audit.json"), JSON.stringify({ widths: WIDTHS, urls: targets, rejected, externalRequestsBlocked: blocked, results }, null, 1));
const bad = results.filter((r) => r.verdict === "FAIL");
const md = [`## Auditoría de URLs públicas`, "", `URLs: ${targets.length} · anchos: ${WIDTHS.join("/")} · combinaciones con defectos: **${bad.length}** de ${results.length} · peticiones externas bloqueadas: ${blocked}`];
if (rejected.length) md.push("", "Rechazadas (fuera de dominios permitidos): " + rejected.map((x) => "`" + x + "`").join(", "));
md.push("", "| URL | " + WIDTHS.join(" | ") + " | SEO |", "|---|" + WIDTHS.map(() => "---").join("|") + "|---|");
for (const u of targets) {
  const rs = results.filter((r) => r.url === u);
  const seo = [...new Set(rs.flatMap((r) => r.seoIssues))];
  md.push(`| ${u.replace(/^https:\/\//, "")} | ${WIDTHS.map((w) => { const r = rs.find((x) => x.w === w); return r ? (r.verdict === "OK" ? "OK" : `FALLO (${r.defects.length})`) : "-"; }).join(" | ")} | ${seo.join("; ") || "OK"} |`);
}
if (bad.length) { md.push("", "### Defectos"); for (const r of bad.slice(0, 60)) { md.push(`- ${r.url.replace(/^https:\/\//, "")} ${r.w}px: ${r.defects.join("; ")}`); for (const s of r.small.slice(0, 2)) md.push(`  - texto pequeño: ${s}`); for (const s of r.broken.slice(0, 2)) md.push(`  - imagen rota: ${s}`); for (const s of r.errs.slice(0, 2)) md.push(`  - error: ${s.replace(/[\r\n|]/g, " ")}`); } }
fs.writeFileSync(path.join(OUT, "public-url-audit.md"), md.join("\n") + "\n");
console.log(`\n${bad.length} combinaciones con defectos de ${results.length}.`);
process.exit(STRICT && bad.length ? 1 : 0);
