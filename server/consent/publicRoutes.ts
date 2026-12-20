/**
 * CAP-07 · Baja de un consentimiento desde el enlace del correo (sin sesión, HTML del servidor, sin JavaScript).
 *  - GET  /consentimiento/baja/:token  pide confirmar (no consume nada).
 *  - POST /consentimiento/baja/:token  registra la retirada (idempotente).
 * Un enlace que no vale (inexistente, de otra empresa o manipulado) responde siempre igual. La página no redirige a ningún
 * destino externo: solo ofrece volver a la web de la propia empresa (destinos cerrados por defecto).
 */
import express, { type Request, type Response, type Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { brandedPage } from "../netPublic/brandedPage";
import { minimalKit, tenantVisualKit, type TenantVisualKit } from "../brand/tenantVisualKit";
import { acceptLanguageLocale } from "../newsletter/publicRoutes";
import { consentRegistry } from "./runtime";
import { ConsentNotInstalled } from "./store";

type L = "es" | "de" | "en";
const T: Record<L, Record<string, string>> = {
  es: { ask: "¿Retirar tu consentimiento?", askText: "Dejaremos de usar tu correo para esta finalidad. Puedes volver a darlo cuando quieras.", btn: "Retirar mi consentimiento", done: "Consentimiento retirado", doneText: "Hemos registrado tu baja.", bad: "Enlace no válido", badText: "Este enlace no es válido.", busy: "No disponible ahora", busyText: "Inténtalo de nuevo en unos minutos." },
  de: { ask: "Einwilligung widerrufen?", askText: "Wir verwenden deine E-Mail-Adresse für diesen Zweck nicht mehr. Du kannst jederzeit erneut zustimmen.", btn: "Meine Einwilligung widerrufen", done: "Einwilligung widerrufen", doneText: "Wir haben deinen Widerruf registriert.", bad: "Ungültiger Link", badText: "Dieser Link ist ungültig.", busy: "Derzeit nicht verfügbar", busyText: "Bitte versuche es in einigen Minuten erneut." },
  en: { ask: "Withdraw your consent?", askText: "We will stop using your email for this purpose. You can give it again at any time.", btn: "Withdraw my consent", done: "Consent withdrawn", doneText: "We have recorded your withdrawal.", bad: "Invalid link", badText: "This link is not valid.", busy: "Not available right now", busyText: "Please try again in a few minutes." },
};
const tokenOf = (req: Request) => String(req.params.token ?? "").slice(0, 80);

async function kit(): Promise<TenantVisualKit> {
  try {
    return await tenantVisualKit();
  } catch {
    return minimalKit({ brand: "", legalLine: "" });
  }
}
async function show(res: Response, status: number, l: L, kind: "info" | "success" | "error" | "warning", title: string, text: string, post = false) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  const k = await kit();
  brandedPage(res, status, k, { locale: l, kind, title, text, cta: post ? { label: T[l].btn, method: "POST" } : undefined });
}

export function createConsentPublicRouter(): Router {
  const r = express.Router();
  r.use(
    "/consentimiento",
    rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `cs:${ipKeyGenerator(req.ip ?? "")}`, handler: (req, res) => void show(res, 429, acceptLanguageLocale(req.headers["accept-language"]) as L, "warning", T.es.busy, T.es.busyText) }),
  );
  const form = express.urlencoded({ extended: false, limit: "2kb" });
  const lang = (req: Request) => acceptLanguageLocale(req.headers["accept-language"], "es") as L;
  r.get("/consentimiento/baja/:token", async (req, res) => {
    const l = lang(req);
    try {
      const rec = await consentRegistry().recordForToken(tokenOf(req));
      if (!rec) return await show(res, 404, l, "error", T[l].bad, T[l].badText);
      await show(res, 200, l, "info", T[l].ask, T[l].askText, true);
    } catch (e) {
      if (!(e instanceof ConsentNotInstalled)) console.error("[consent] baja GET:", (e as Error).message.slice(0, 200));
      await show(res, 503, l, "warning", T[l].busy, T[l].busyText);
    }
  });
  r.post("/consentimiento/baja/:token", form, async (req, res) => {
    const l = lang(req);
    try {
      const out = await consentRegistry().withdrawByToken(tokenOf(req));
      if (!out.ok) return await show(res, 404, l, "error", T[l].bad, T[l].badText);
      await show(res, 200, l, "success", T[l].done, T[l].doneText);
    } catch (e) {
      if (!(e instanceof ConsentNotInstalled)) console.error("[consent] baja POST:", (e as Error).message.slice(0, 200));
      await show(res, 503, l, "warning", T[l].busy, T[l].busyText);
    }
  });
  return r;
}
