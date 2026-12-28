/**
 * Solicitud de presupuesto del cotizador y del configurador de la web (CAP-09). Público (la web no tiene sesión), pero:
 *  - el envío tiene que salir de la propia web (misma comprobación de origen que los formularios);
 *  - la empresa es la del host resuelto por el servidor; no hay ningún campo de empresa en la entrada;
 *  - el precio lo calcula el servidor (ver `studioQuoteRequest.ts`); no hay campo de importe en la entrada.
 * Códigos: 400 datos no válidos, 403 origen ajeno, 404 bloque inexistente, 409 selección o precio ya no vigentes, 429 límite, 503 servicio.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { publicProcedure, router } from "../_core/trpc";
import { QuoteRequestError, processQuoteRequest, type QuoteRequestCode } from "../studioQuoteRequest";
import { sameSiteRequest } from "../_core/studioFormsSubmit";
import { PAGE_INPUT_RE } from "../../shared/studio/pagePaths";

const CODE: Record<QuoteRequestCode, TRPCError["code"]> = { BAD_REQUEST: "BAD_REQUEST", NOT_FOUND: "NOT_FOUND", CONFLICT: "CONFLICT", TOO_MANY_REQUESTS: "TOO_MANY_REQUESTS", SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE" };
const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const qty = z.number().int().min(1).max(1000);
const metric = z.number().int().min(0).max(100_000_000);

export const studioQuoteInput = z.object({
  slug: z.string().regex(PAGE_INPUT_RE),
  blockId: z.string().regex(/^[a-z0-9-]{1,40}$/i),
  requestId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  selection: z.object({
    plan: key,
    interval: z.enum(["month", "year"]),
    items: z.array(z.object({ key, quantity: qty.optional() })).max(100).optional(),
    users: metric.optional(), sites: metric.optional(), storageGb: metric.optional(),
    metrics: z.record(key, metric).optional(),
  }).strict(),
  /** Lo que la persona vio (céntimos). Solo sirve para avisarle de un cambio; el servidor nunca lo usa para cobrar ni registrar. */
  seen: z.object({ monthlyCents: z.number().int(), yearlyCents: z.number().int(), onceCents: z.number().int(), catalogVersion: z.string().max(200) }).optional(),
  values: z.object({ name: z.string().max(200), email: z.string().max(200), phone: z.string().max(40).optional(), company: z.string().max(200).optional(), message: z.string().max(4000).optional() }),
  consent: z.boolean(),
  website: z.string().max(500).optional(),
  elapsedMs: z.number().int().min(0).optional(),
  meta: z.object({
    page: z.string().max(200).optional(),
    utm: z.object({ source: z.string().max(100), medium: z.string().max(100), campaign: z.string().max(100), term: z.string().max(100), content: z.string().max(100) }).partial().optional(),
  }).optional(),
  captchaToken: z.string().max(2048).optional(),
}).strict();

export const studioQuoteRouter = router({
  request: publicProcedure.input(studioQuoteInput).mutation(async ({ input, ctx }) => {
    const hdr = (n: string) => { const v = ctx.req.headers[n]; return Array.isArray(v) ? v[0] : v; };
    if (!sameSiteRequest({ origin: hdr("origin"), referer: hdr("referer"), hosts: [hdr("x-forwarded-host"), hdr("host")] })) {
      throw new TRPCError({ code: "FORBIDDEN", message: "No se ha podido enviar la solicitud desde esta dirección." });
    }
    const ip = ctx.req.ip || ctx.req.socket.remoteAddress || "desconocida";
    try {
      const { defaultQuoteRequestDeps } = await import("../studioQuoteRuntime");
      return await processQuoteRequest(input as never, ip, await defaultQuoteRequestDeps());
    } catch (e) {
      // El motivo concreto viaja entre corchetes al final para que la web distinga «precio cambiado» de «selección no válida»
      if (e instanceof QuoteRequestError) throw new TRPCError({ code: CODE[e.code], message: `${e.message} [${e.reason}]` });
      throw e;
    }
  }),
});
