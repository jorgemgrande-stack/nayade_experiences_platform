/**
 * Documentos del comprador de un pedido de la tienda, en el idioma de la operación: nombres de línea traducidos, bono
 * (HTML y PDF) y página de gestión. Todo sale de la base de datos, los ajustes de marca y la URL pública de la empresa
 * EN CURSO; no se guarda nada ni se comparte ninguna caché, así que una empresa no puede recibir nada de otra.
 *
 * El bono se genera al momento (adjunto o descarga): no hay ficheros que reutilizar ni que mezclar.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { chosenSessionLines } from "../shared/recurringSessions";
import { getDb } from "./db";
import { experiences, experienceVariants, reservations } from "../drizzle/schema";
import { brandName, brandSetting } from "./tenantBrand";
import { getTrustedBaseUrl } from "./_core/publicUrl";
import { orderViewPath, orderVoucherPath } from "./_core/signedLinks";
import { siteUiText } from "../shared/siteUiText";
import { consentFromLog, participantsFromLog } from "../shared/checkoutExtras";
import { stageOfOrder, orderStageLabelIn, type OrderStage } from "../shared/shopOrders";
import { formatEuros } from "../shared/storefront";
import { cartItemDate } from "../shared/publicSite";

type Row = typeof reservations.$inferSelect;

export const bcpOf = (locale: string): string => (locale === "de" ? "de-DE" : locale === "en" ? "en-GB" : "es-ES");

export function lineDate(bookingDate: string | null | undefined, locale: string): string | null {
  return cartItemDate(bookingDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" }, bcpOf(locale));
}

/**
 * Nombre de cada línea en el idioma pedido, con las traducciones VALIDADAS de producto y opción. El pedido guarda el
 * nombre en el idioma principal («Título · Opción + suplementos»): solo se sustituye lo que coincide exactamente.
 */
export async function localizedLineNames(rows: Array<Pick<Row, "id" | "productId" | "productName">>, locale: string): Promise<Map<number, string>> {
  const out = new Map<number, string>(rows.map((r) => [r.id, r.productName]));
  try {
    const db = await getDb();
    const ids = Array.from(new Set(rows.map((r) => r.productId)));
    if (!db || !ids.length) return out;
    const { sqlI18nRepo } = await import("./i18nSqlRepo");
    const repo = sqlI18nRepo();
    const [products, variants] = await Promise.all([repo.listContentTranslations("product", locale, true), repo.listContentTranslations("variant", locale, true)]);
    if (!products.length && !variants.length) return out;
    const principal = await db.select({ id: experiences.id, title: experiences.title }).from(experiences).where(inArray(experiences.id, ids));
    const principalVariants = variants.length
      ? await db.select({ id: experienceVariants.id, experienceId: experienceVariants.experienceId, name: experienceVariants.name }).from(experienceVariants).where(inArray(experienceVariants.experienceId, ids))
      : [];
    for (const r of rows) {
      let name = r.productName;
      const base = principal.find((p) => p.id === r.productId)?.title;
      const title = products.find((t) => t.entityKey === String(r.productId))?.fields.title;
      if (base && title && name.startsWith(base)) name = title + name.slice(base.length);
      for (const v of principalVariants.filter((x) => x.experienceId === r.productId)) {
        const translated = variants.find((t) => t.entityKey === String(v.id))?.fields.name;
        const tail = ` · ${v.name}`;
        const at = name.indexOf(tail);
        const end = at + tail.length;
        if (translated && at >= 0 && (end === name.length || name.startsWith(" +", end))) name = `${name.slice(0, at)} · ${translated}${name.slice(end)}`;
      }
      out.set(r.id, name);
    }
  } catch (e) {
    console.error("[orderDocuments] No se pudieron leer las traducciones del pedido:", (e as Error).message);
  }
  return out;
}

/** Líneas del pedido de tienda (solo pedidos web directos, sin presupuesto). */
export async function shopOrderRows(merchantOrder: string): Promise<Row[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), eq(reservations.channel, "ONLINE_DIRECTO"), isNull(reservations.quoteId)));
  return rows.sort((a, b) => a.id - b.id);
}

/** Estados en los que el comprador tiene bono: pagado, preparado o entregado. */
export const VOUCHER_STAGES: readonly OrderStage[] = ["paid", "prepared", "delivered"];
export const hasVoucher = (rows: Row[]): boolean => rows.length > 0 && VOUCHER_STAGES.includes(stageOfOrder(rows));

export const orderViewUrl = (merchantOrder: string): string => `${getTrustedBaseUrl()}${orderViewPath(merchantOrder)}`;
export const orderVoucherUrl = (merchantOrder: string): string => `${getTrustedBaseUrl()}${orderVoucherPath(merchantOrder)}`;

const eur = (cents: number): string => formatEuros(cents / 100) ?? "0,00 €";
const esc = (v: unknown): string => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const httpUrl = (v: string | null | undefined): string | null => (v && /^https?:\/\//i.test(v) ? v : null);

function brandColorOr(key: string, fallback: string): string {
  const v = brandSetting(key, "").trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

function absoluteAsset(url: string): string | null {
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return `${getTrustedBaseUrl()}${url}`;
  return httpUrl(url);
}

export interface OrderDocumentOptions {
  /** «voucher»: documento imprimible; «page»: página de gestión con estado y descarga. */
  kind: "voucher" | "page";
  locale: string;
}

/** HTML del bono o de la página de gestión. Todo el texto se escapa. */
export async function buildOrderDocumentHtml(rows: Row[], o: OrderDocumentOptions): Promise<string> {
  const ui = siteUiText(o.locale);
  const first = rows[0];
  const names = await localizedLineNames(rows, o.locale);
  const lineCents = rows.reduce((s, r) => s + (Number(r.amountTotal) || 0), 0);
  const paidCents = rows.reduce((s, r) => s + (Number(r.amountPaid) || 0), 0);
  const color = brandColorOr("brand_primary_color", "#1f2937");
  const logo = absoluteAsset(brandSetting("brand_logo_url", ""));
  const contact = [brandSetting("email_reservations", ""), brandSetting("brand_support_phone", "") || brandSetting("brand_phone", ""), brandSetting("brand_location", "")].filter(Boolean);
  const urls = rows.map((r) => consentFromLog(r.changesLog)).find(Boolean)?.urls ?? {};
  const policies = [
    [ui.vchTerms, httpUrl(urls.terms)],
    [ui.vchPrivacy, httpUrl(urls.privacy)],
    [ui.vchCancellationPolicy, httpUrl(urls.cancellation)],
  ].filter((p): p is [string, string] => !!p[1]);
  const lines = rows
    .map((r) => {
      const date = lineDate(r.bookingDate, o.locale);
      const people = participantsFromLog(r.changesLog);
      const sessions = chosenSessionLines(r.changesLog, o.locale);
      return `<tr><td>${esc(names.get(r.id))}${date ? `<br><small><strong>${esc(ui.emDateLabel)}</strong> ${esc(date)}</small>` : ""}${sessions.length ? `<br><small><strong>${esc(ui.emSessionsLabel)}</strong><br>${sessions.map(esc).join("<br>")}</small>` : ""}${people.length ? `<br><small><strong>${esc(ui.emParticipantsLabel)}</strong> ${people.map(esc).join(", ")}</small>` : ""}</td><td class="n">${Number(r.people ?? 1)}</td><td class="n">${esc(eur(Number(r.amountTotal) || 0))}</td></tr>`;
    })
    .join("");
  const purchased = new Date(Number(first.paidAt || first.createdAt)).toLocaleDateString(bcpOf(o.locale), { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" });
  const stage = stageOfOrder(rows);
  const title = `${ui.vchTitle} ${first.merchantOrder} · ${brandName()}`;
  return `<!DOCTYPE html>
<html lang="${esc(o.locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title>
<style>
body{font-family:Arial,Helvetica,sans-serif;color:#111827;margin:0;padding:24px;background:#fff}
main{max-width:640px;margin:0 auto}
header{border-bottom:4px solid ${color};padding-bottom:16px;display:flex;align-items:center;gap:16px}
header img{max-height:64px;max-width:180px}
h1{font-size:22px;margin:20px 0 4px;color:${color}}
table{width:100%;border-collapse:collapse;margin:16px 0}
td,th{padding:8px 0;border-bottom:1px solid #e5e7eb;text-align:left;vertical-align:top;font-size:14px}
.n{text-align:right;white-space:nowrap;padding-left:12px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;font-size:14px}
dt{color:#6b7280}dd{margin:0}
.total{font-size:18px;font-weight:700}
.button{display:inline-block;background:${color};color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:700}
footer{margin-top:24px;font-size:12px;color:#6b7280;line-height:1.6}
a{color:${color}}
</style></head><body><main>
<header>${logo ? `<img src="${esc(logo)}" alt="${esc(brandName())}">` : ""}<strong>${esc(brandName())}</strong></header>
<h1>${esc(ui.vchTitle)} · ${esc(first.merchantOrder)}</h1>
${o.kind === "voucher" ? `<p>${esc(ui.vchIntro)}</p>` : ""}
<dl>
<dt>${esc(ui.vchHolder)}</dt><dd>${esc(first.customerName)}</dd>
<dt>${esc(ui.emOrderNo)}</dt><dd>${esc(first.merchantOrder)}</dd>
<dt>${esc(ui.vchPurchased)}</dt><dd>${esc(purchased)}</dd>
<dt>${esc(ui.emStatusLabel)}</dt><dd>${esc(orderStageLabelIn(stage, ui))}</dd>
${first.invoiceNumber ? `<dt>${esc(ui.emInvoiceLabel)}</dt><dd>${esc(first.invoiceNumber)}</dd>` : ""}
</dl>
<table><thead><tr><th>${esc(ui.emColItem)}</th><th class="n">${esc(ui.emColQty)}</th><th class="n">${esc(ui.emColAmount)}</th></tr></thead><tbody>${lines}
<tr class="total"><td colspan="2">${esc(ui.emTotalVat)}</td><td class="n">${esc(eur(paidCents > 0 ? paidCents : lineCents))}</td></tr></tbody></table>
${o.kind === "page" && hasVoucher(rows) ? `<p><a class="button" href="${esc(orderVoucherPath(first.merchantOrder))}">${esc(ui.vchDownload)}</a></p>` : ""}
<p>${esc(ui.vchChanges)}</p>
<footer>
${contact.length ? `<div><strong>${esc(ui.vchContact)}:</strong> ${contact.map(esc).join(" · ")}</div>` : ""}
${policies.length ? `<div>${policies.map(([label, href]) => `<a href="${esc(href)}">${esc(label)}</a>`).join(" · ")}</div>` : ""}
${o.kind === "voucher" ? `<div>${esc(orderViewUrl(first.merchantOrder))}</div>` : ""}
</footer>
</main></body></html>`;
}

export function voucherFileName(merchantOrder: string, locale: string): string {
  return `${siteUiText(locale).vchFileName}-${merchantOrder.replace(/[^A-Za-z0-9_-]/g, "")}.pdf`;
}

/** Cuánto espera un correo a su bono antes de salir sin él (lleva el enlace para descargarlo). */
export const VOUCHER_TIMEOUT_MS = 20_000;

type VoucherRenderer = (html: string) => Promise<Buffer>;
let rendererForTests: VoucherRenderer | null = null;
/** Pruebas: sustituye el navegador que genera el PDF (no debe arrancarse uno real para probar un pedido). */
export function setVoucherRendererForTests(r: VoucherRenderer | null): void {
  rendererForTests = r;
}

export async function buildVoucherPdf(rows: Row[], locale: string, timeoutMs = VOUCHER_TIMEOUT_MS): Promise<{ name: string; content: Buffer }> {
  const html = await buildOrderDocumentHtml(rows, { kind: "voucher", locale });
  const render = rendererForTests ?? (await import("./pdfGenerator")).htmlToPdf;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("El bono tarda demasiado en generarse")), timeoutMs);
  });
  try {
    const content = await Promise.race([render(html), late]);
    return { name: voucherFileName(rows[0].merchantOrder, locale), content };
  } finally {
    clearTimeout(timer);
  }
}
