/**
 * whatsappButton.* — botón flotante de WhatsApp de la web pública de la empresa (17/11/2026): activo o no, número
 * (el WhatsApp de la empresa, `brand_whatsapp`, el mismo de «Primeros pasos»), posición y mensaje inicial por idioma.
 * Solo enlaza con wa.me: no envía nada ni usa servicios de chat de terceros. Sin claves ni secretos: se puede
 * gestionar también desde una sesión de soporte con modificación (queda registrada).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { readSettings, upsertSettings } from "../setupWizardDb";
import {
  normalizeWhatsapp, normalizeWhatsappLink, parseWhatsappButtonConfig, WHATSAPP_BUTTON_SETTING, WHATSAPP_CORNERS, WHATSAPP_DEVICES, WHATSAPP_GREETING_MAX,
  WHATSAPP_LABEL_MAX, WHATSAPP_LINK_MAX, WHATSAPP_LOCALE_RE, WHATSAPP_MESSAGE_MAX, WHATSAPP_MODES, WHATSAPP_OFFSET_MAX, WHATSAPP_PAGES_MAX,
  WHATSAPP_POSITIONS, WHATSAPP_SCOPES, WHATSAPP_SHAPES, WHATSAPP_SIZES,
} from "../../shared/whatsappButton";

const WHATSAPP_SETTING = "brand_whatsapp";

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
    labels: texts(WHATSAPP_LABEL_MAX).optional(),
    greetings: texts(WHATSAPP_GREETING_MAX).optional(),
    offsetX: offset.optional(),
    offsetY: offset.optional(),
    mobileOffsetX: offset.optional(),
    mobileOffsetY: offset.optional(),
    scope: z.enum(WHATSAPP_SCOPES).optional(),
    pages: z.array(z.string().max(200).startsWith("/")).max(WHATSAPP_PAGES_MAX).optional(),
    hideOn: z.array(z.enum(WHATSAPP_DEVICES)).max(3).optional(),
  })
  .strict();

export const whatsappButtonRouter = router({
  get: adminProcedure.query(async () => {
    const s = await readSettings([WHATSAPP_SETTING, WHATSAPP_BUTTON_SETTING]);
    const whatsapp = (s[WHATSAPP_SETTING] ?? "").trim();
    return { whatsapp, valid: normalizeWhatsapp(whatsapp) !== null, ...parseWhatsappButtonConfig(s[WHATSAPP_BUTTON_SETTING]) };
  }),

  save: adminProcedure.input(whatsappButtonInput).mutation(async ({ input }) => {
    const before = parseWhatsappButtonConfig((await readSettings([WHATSAPP_BUTTON_SETTING]))[WHATSAPP_BUTTON_SETTING]);
    const { whatsapp, ...fields } = input;
    const next = { ...before, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) } as typeof before;
    const phone = whatsapp ? normalizeWhatsapp(whatsapp) : null;
    if (whatsapp && !phone) throw new TRPCError({ code: "BAD_REQUEST", message: "Indica un móvil con WhatsApp (un fijo no sirve); con prefijo, como +49, si es de fuera de España" });
    const link = next.link ? normalizeWhatsappLink(next.link) : null;
    if (next.link && !link) throw new TRPCError({ code: "BAD_REQUEST", message: "El enlace tiene que ser un enlace oficial de WhatsApp (https://wa.me/… o https://api.whatsapp.com/send?phone=…)" });
    if (next.enabled && next.mode === "number" && !phone) throw new TRPCError({ code: "BAD_REQUEST", message: "Para mostrar el botón hace falta el número de WhatsApp de la empresa" });
    if (next.enabled && next.mode === "link" && !link) throw new TRPCError({ code: "BAD_REQUEST", message: "Para mostrar el botón hace falta el enlace de WhatsApp" });
    // La lectura defensiva también limpia lo que se guarda (textos vacíos, idiomas raros, repetidos)
    const stored = parseWhatsappButtonConfig(JSON.stringify({ ...next, link: link ?? "" }));
    await upsertSettings([
      { key: WHATSAPP_SETTING, value: whatsapp, label: "WhatsApp de la empresa", category: "negocio" },
      { key: WHATSAPP_BUTTON_SETTING, value: JSON.stringify(stored), label: "Botón flotante de WhatsApp de la web", category: "web", valueType: "json" },
    ]);
    const s = await readSettings([WHATSAPP_SETTING, WHATSAPP_BUTTON_SETTING]);
    return { whatsapp: (s[WHATSAPP_SETTING] ?? "").trim(), valid: phone !== null, ...parseWhatsappButtonConfig(s[WHATSAPP_BUTTON_SETTING]) };
  }),
});
