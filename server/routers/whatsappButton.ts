/**
 * whatsappButton.* — botón flotante de WhatsApp de la web pública de la empresa (17/11/2026): activo o no, número
 * (el WhatsApp de la empresa, `brand_whatsapp`, el mismo de «Primeros pasos»), posición y mensaje inicial por idioma.
 * «Guardar» deja un borrador; la web cambia con «Publicar» (server/whatsappButtonDb.ts).
 * Solo enlaza con wa.me: no envía nada ni usa servicios de chat de terceros. Sin claves ni secretos: se puede
 * gestionar también desde una sesión de soporte con modificación (queda registrada).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { discardWhatsappDraft, publishWhatsappDraft, readWhatsappState, saveWhatsappDraft, withWhatsappPaths } from "../whatsappButtonDb";
import {
  normalizeWhatsapp, normalizeWhatsappLink, parseWhatsappButtonConfig, WHATSAPP_CORNERS, WHATSAPP_DEVICES, WHATSAPP_GREETING_MAX, WHATSAPP_ICON_SVG_MAX,
  WHATSAPP_LABEL_MAX, WHATSAPP_LINK_MAX, WHATSAPP_LOCALE_RE, WHATSAPP_MESSAGE_MAX, WHATSAPP_MODES, WHATSAPP_OFFSET_MAX, WHATSAPP_PAGES_MAX,
  WHATSAPP_POSITIONS, WHATSAPP_SCOPES, WHATSAPP_SHAPES, WHATSAPP_SIZES,
} from "../../shared/whatsappButton";

const texts = (max: number) => z.record(z.string().regex(WHATSAPP_LOCALE_RE), z.string().trim().max(max));
const offset = z.number().int().min(0).max(WHATSAPP_OFFSET_MAX);

export const whatsappButtonInput = z
  .object({
    enabled: z.boolean(),
    /** Móvil con WhatsApp; con prefijo internacional si no es de España (como +49…). */
    whatsapp: z.string().trim().max(25),
    position: z.enum(WHATSAPP_POSITIONS),
    messages: texts(WHATSAPP_MESSAGE_MAX),
    // Opcionales: quien guarde sin ellos (versiones anteriores del editor) conserva lo que tenía
    mode: z.enum(WHATSAPP_MODES).optional(),
    link: z.string().trim().max(WHATSAPP_LINK_MAX).optional(),
    shape: z.enum(WHATSAPP_SHAPES).optional(),
    size: z.enum(WHATSAPP_SIZES).optional(),
    corners: z.enum(WHATSAPP_CORNERS).optional(),
    color: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).optional(),
    /** Se sanea por lista blanca al guardar; vacío (o no seguro) = el icono de WhatsApp. */
    iconSvg: z.string().max(WHATSAPP_ICON_SVG_MAX).optional(),
    labels: texts(WHATSAPP_LABEL_MAX).optional(),
    greetings: texts(WHATSAPP_GREETING_MAX).optional(),
    offsetX: offset.optional(),
    offsetY: offset.optional(),
    mobileOffsetX: offset.optional(),
    mobileOffsetY: offset.optional(),
    scope: z.enum(WHATSAPP_SCOPES).optional(),
    pageIds: z.array(z.number().int().positive()).max(WHATSAPP_PAGES_MAX).optional(),
    hideOn: z.array(z.enum(WHATSAPP_DEVICES)).max(3).optional(),
  })
  .strict();

/** Lo que edita Studio: el borrador si lo hay, con las rutas de sus páginas para pintarlo en el lienzo y la vista previa. */
async function current() {
  const state = await readWhatsappState();
  return { whatsapp: state.whatsapp, valid: normalizeWhatsapp(state.whatsapp) !== null, pending: state.pending, ...(await withWhatsappPaths(state.config)) };
}

export const whatsappButtonRouter = router({
  get: adminProcedure.query(current),

  save: adminProcedure.input(whatsappButtonInput).mutation(async ({ input }) => {
    const before = (await readWhatsappState()).config;
    const { whatsapp, ...fields } = input;
    const next = { ...before, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) } as typeof before;
    const phone = whatsapp ? normalizeWhatsapp(whatsapp) : null;
    if (whatsapp && !phone) throw new TRPCError({ code: "BAD_REQUEST", message: "Indica un móvil con WhatsApp (un fijo no sirve); con prefijo, como +49, si es de fuera de España" });
    const link = next.link ? normalizeWhatsappLink(next.link) : null;
    if (next.link && !link) throw new TRPCError({ code: "BAD_REQUEST", message: "El enlace tiene que ser un enlace oficial de WhatsApp (https://wa.me/… o https://api.whatsapp.com/send?phone=…)" });
    if (next.enabled && next.mode === "number" && !phone) throw new TRPCError({ code: "BAD_REQUEST", message: "Para mostrar el botón hace falta el número de WhatsApp de la empresa" });
    if (next.enabled && next.mode === "link" && !link) throw new TRPCError({ code: "BAD_REQUEST", message: "Para mostrar el botón hace falta el enlace de WhatsApp" });
    await saveWhatsappDraft({ ...next, link: link ?? "" }, whatsapp);
    return current();
  }),

  /** Lo llama «Publicar» de Studio. */
  publish: adminProcedure.mutation(async () => ({ published: await publishWhatsappDraft(), ...(await current()) })),

  discard: adminProcedure.mutation(async () => {
    await discardWhatsappDraft();
    return current();
  }),
});
