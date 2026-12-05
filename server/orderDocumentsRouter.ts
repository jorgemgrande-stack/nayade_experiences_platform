/**
 * Enlaces de gestión del comprador (firmados, sin sesión), en el idioma de su pedido:
 *   GET /api/orders/view?o=<pedido>&sig=…     estado, líneas y descarga del bono
 *   GET /api/orders/voucher?o=<pedido>&sig=…  bono en PDF
 * La firma incluye la empresa (server/_core/signedLinks.ts): un enlace de una empresa no abre nada en otra.
 */
import { Router, type Request, type Response } from "express";
import { verifyOrderLink } from "./_core/signedLinks";
import { siteUiText } from "../shared/siteUiText";
import { companyPurchaseLocales } from "./operationLocale";

const router = Router();

function secureHeaders(res: Response) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
}

async function signedOrder(req: Request, res: Response) {
  secureHeaders(res);
  const o = typeof req.query.o === "string" ? req.query.o.trim() : "";
  const valid = !!o && o.length <= 30 && verifyOrderLink(o, req.query.sig);
  const { shopOrderRows } = await import("./orderDocuments");
  const rows = valid ? await shopOrderRows(o) : [];
  if (!rows.length) {
    const ui = siteUiText((await companyPurchaseLocales()).defaultLocale);
    res.status(valid ? 404 : 401).type("text/plain; charset=utf-8").send(ui.vchLinkInvalid);
    return null;
  }
  const { ensureOrderLocale } = await import("./checkoutExtrasDb");
  return { rows, locale: (await ensureOrderLocale(o)).locale };
}

router.get("/api/orders/view", async (req, res) => {
  try {
    const order = await signedOrder(req, res);
    if (!order) return;
    const { buildOrderDocumentHtml } = await import("./orderDocuments");
    res.type("text/html; charset=utf-8").send(await buildOrderDocumentHtml(order.rows, { kind: "page", locale: order.locale }));
  } catch (e) {
    console.error("[OrderView] Error:", (e as Error).message);
    res.status(500).type("text/plain").send("Error");
  }
});

router.get("/api/orders/voucher", async (req, res) => {
  try {
    const order = await signedOrder(req, res);
    if (!order) return;
    const { hasVoucher, buildVoucherPdf } = await import("./orderDocuments");
    if (!hasVoucher(order.rows)) {
      res.status(409).type("text/plain; charset=utf-8").send(siteUiText(order.locale).vchUnavailable);
      return;
    }
    const pdf = await buildVoucherPdf(order.rows, order.locale);
    res.setHeader("Content-Disposition", `attachment; filename="${pdf.name}"`);
    res.type("application/pdf").send(pdf.content);
  } catch (e) {
    console.error("[OrderVoucher] Error:", (e as Error).message);
    res.status(500).type("text/plain").send("Error");
  }
});

export default router;
