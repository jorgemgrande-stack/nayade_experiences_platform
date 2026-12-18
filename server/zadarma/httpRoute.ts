/**
 * Avisos de Zadarma (llamadas y SMS) en el dominio de CADA empresa: GET y POST /api/zadarma/webhook. Fuera de /api/trpc.
 *
 *  - La empresa sale del dominio de la petición (resolución de empresas del arranque), nunca del cuerpo.
 *  - GET con `zd_echo`: se devuelve exactamente ese valor (validación de la URL en Zadarma).
 *  - POST: la cabecera `Signature` se verifica con el secreto de la cuenta DE ESA empresa (tiempo constante); sin secreto,
 *    sin firma o con otra firma → 401 y nada cambia. Los avisos de un número que no es de la empresa se descartan.
 *  - Con la integración apagada o sin licencia, 200 sin guardar nada (Zadarma no reintenta contra un error).
 */
import express, { type Request, type RequestHandler, type Response, type Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { getTenantIdOrDefault, isMultiTenant } from "../_core/tenant";
import { ZADARMA_WEBHOOK_PATH } from "../../shared/zadarma";
import { CallsService } from "./calls";
import type { ZadarmaDeps } from "./deps";
import { moduleAccess, zadarmaDeps, zadarmaMode } from "./runtime";
import { SmsService } from "./sms";
import { webhookSignatureValid } from "./signing";
import { meterWebhook } from "./usageMeter";

const log = (event: string, extra: Record<string, unknown> = {}) => console.warn(JSON.stringify({ ctx: "Zadarma", event, ...extra }));

export interface ZadarmaWebhookOptions { deps?: () => ZadarmaDeps; licensed?: () => Promise<boolean>; perIpMinute?: number }

export function zadarmaWebhookHandlers(o: ZadarmaWebhookOptions = {}) {
  const deps = o.deps ?? zadarmaDeps;
  const licensed = o.licensed ?? (async () => Object.values(await moduleAccess(true)).some((a) => a.allowed));
  const get: RequestHandler = (req: Request, res: Response) => {
    const echo = req.query.zd_echo;
    if (typeof echo !== "string" || !/^[\w.-]{1,100}$/.test(echo)) return void res.status(404).end();
    res.status(200).type("text/plain").send(echo);
  };
  const post: RequestHandler = async (req: Request, res: Response) => {
    if (!o.deps && (!isMultiTenant() || zadarmaMode() === "off")) return void res.status(404).json({ error: "not_found" });
    const echo = req.query.zd_echo ?? (req.body as Record<string, unknown> | undefined)?.zd_echo;
    if (typeof echo === "string" && /^[\w.-]{1,100}$/.test(echo)) return void res.status(200).type("text/plain").send(echo);
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const event = typeof body.event === "string" ? body.event : "";
    const d = deps();
    const secret = await d.webhookSecret();
    const signature = req.headers["signature"];
    if (!webhookSignatureValid(event, body, typeof signature === "string" ? signature : undefined, secret)) {
      log("signature_rejected", { event: event.slice(0, 30), configured: !!secret });
      return void res.status(401).json({ error: "unauthorized" });
    }
    if (!(await licensed())) return void res.status(200).json({ ok: true, ignored: "not_licensed" });
    try {
      const detail = event === "SMS" ? { outcome: await new SmsService(d).handleInbound(body), billable: null } : await new CallsService(d).handleDetailed(body);
      const outcome = detail.outcome;
      meterWebhook(body, outcome, detail.billable);
      res.status(200).json({ ok: true, outcome });
    } catch (e) {
      log("webhook_error", { error: e instanceof Error ? e.name.slice(0, 60) : "error" });
      res.status(500).json({ error: "error" });
    }
  };
  return { get, post };
}

export function createZadarmaWebhookRouter(o: ZadarmaWebhookOptions = {}): Router {
  const r = express.Router({ caseSensitive: true });
  const limiter = rateLimit({ windowMs: 60_000, limit: o.perIpMinute ?? 600, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `zd-webhook:${getTenantIdOrDefault()}:${ipKeyGenerator(req.ip ?? "")}` });
  const h = zadarmaWebhookHandlers(o);
  const parse = [express.urlencoded({ extended: true, limit: "256kb" }), express.json({ limit: "256kb" })];
  r.get(ZADARMA_WEBHOOK_PATH, limiter, h.get);
  r.post(ZADARMA_WEBHOOK_PATH, limiter, ...parse, (req, res, next) => void Promise.resolve(h.post(req, res, next)).catch(next));
  return r;
}
