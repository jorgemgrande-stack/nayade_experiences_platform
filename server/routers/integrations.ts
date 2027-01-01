/**
 * integrations.ts — configuración de integraciones por tenant (solo administradores).
 *
 * Disponible en modo multiempresa (en `single` las integraciones siguen en su configuración
 * actual y este router no hace nada). Los secretos se guardan cifrados y NUNCA se devuelven.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { isMultiTenant } from "../_core/tenant";
import { getVault } from "../_core/credentials/runtime";
import { WHATSAPP_PROVIDER } from "../../shared/whatsappCloud";
import { disconnectWhatsapp } from "../whatsappCloud/disconnect";
import { disconnectDeps } from "../whatsappCloud/runtime";
import { getProvider } from "../_core/credentials/catalog";
import { testProvider } from "../_core/credentials/testers";
import { POSTMARK_PROVIDER_ID } from "../mail/tenantPostmark";
import { setPostmarkVerification } from "../mail/tenantPostmarkHealth";
import { integrationHealth, recordCheck } from "../_core/credentials/health";
import { fieldProblems, integrationWritable, panelIntegrations, type VisibilityInput } from "../_core/credentials/presentation";
import { getTenantMode } from "../_core/tenant";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { buildSubscriptionOverview } from "../subscriptionOverview";
import { getDb } from "../db";
import { sql } from "drizzle-orm";
import { getSystemSetting, invalidateConfigCache } from "../config";
import { cleanThemeValues, THEME_EDITABLE_KEYS, ThemeValueError } from "../_core/theme";

/** Ajustes de identidad editables por el administrador del tenant (web y pantalla de acceso). */
const THEME_KEYS = THEME_EDITABLE_KEYS;
export const THEME_LABEL: Record<string, string> = {
  brand_name: "Nombre comercial", brand_logo_url: "Logotipo", panel_logo_url: "Logotipo del panel", brand_favicon_url: "Favicon",
  theme_primary_color: "Color principal", theme_accent_color: "Color de acento", theme_text_color: "Color del texto", theme_font_family: "Tipografía",
  theme_radius: "Radio de bordes", seo_description: "Descripción (SEO)", seo_og_image_url: "Imagen para compartir (SEO)", brand_phone: "Teléfono",
  brand_location: "Dirección", email_reservations: "Correo de contacto", brand_hero_image_url: "Imagen principal de la web",
  login_background_url: "Fondo de la pantalla de acceso", login_welcome_title: "Titular de la pantalla de acceso",
  login_welcome_message: "Mensaje de bienvenida de la pantalla de acceso",
  analytics_ga4_id: "Google Analytics 4", analytics_meta_pixel_id: "Pixel de Meta",
  site_header_cta: "Botón de la cabecera", site_header_cta_label: "Texto del botón de la cabecera", site_header_cta_url: "Enlace del botón de la cabecera",
  site_back_to_top: "Botón «Volver arriba»", site_back_to_top_side: "Lado del botón «Volver arriba»",
  site_header_style: "Estilo de la cabecera", site_header_tone: "Color del texto de la cabecera", site_header_cta_text: "Color del texto del botón de la cabecera", site_header_logo_light: "Logotipo para fondo oscuro", site_finish: "Acabado de la web", site_footer_style: "Estilo del pie", site_footer_text: "Texto del pie", site_footer_contact: "Datos de contacto en el pie", site_footer_social: "Redes sociales del pie", site_footer_payments: "Métodos de pago del pie", site_header_cart: "Carrito en la cabecera",
  site_header_brand: "Logotipo de la cabecera", site_header_phone: "Teléfono en la cabecera", site_header_contact: "Enlace «Contacto» automático", site_header_overlay: "Cabecera sobre la portada", site_header_social: "Redes sociales en la cabecera",
  site_font_heading: "Fuente de los titulares de la web", site_font_body: "Fuente del texto de la web",
  site_appearance: "Apariencia de la web", site_bg_color: "Fondo de la web", site_text_color: "Texto de la web", site_muted_color: "Texto secundario de la web", site_accent_color: "Acento de la web",
  site_chrome_parts: "Ajustes de partes de la cabecera y el pie", site_header_bg_color: "Fondo de la cabecera", site_header_text_color: "Texto de la cabecera", site_footer_bg_color: "Fondo del pie", site_footer_text_color: "Texto del pie (color)",
};
/** Colores que el asistente antiguo y Configuración guardan como `brand_*`: se muestran si no hay `theme_*`. */
const COLOR_FALLBACK: Record<string, string> = { theme_primary_color: "brand_primary_color", theme_accent_color: "brand_accent_color" };

function requireMulti() {
  if (!isMultiTenant()) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Disponible solo en multiempresa" });
  }
}

// Identificadores del catálogo (`ghl`, `imap_tpv`, `mail_smtp`…)
const providerSchema = z.string().regex(/^[a-z][a-z_]{1,31}$/);

/**
 * Qué integraciones le sirven a la empresa (mismo criterio que el menú). Si no se pueden leer las licencias, todas las
 * no heredadas: solo decide qué se muestra, no autoriza nada.
 */
async function integrationVisibility(): Promise<VisibilityInput> {
  try {
    const access = getCapabilityAccess();
    const o = buildSubscriptionOverview({ mode: getTenantMode(), enforcing: access.enforcing(), grants: await access.list(), now: access.currentTime() });
    if (o.licensing !== "capabilities") return { licensed: false, can: () => true };
    // Un módulo Connect contratado y pendiente de configurar enseña su conexión: es justo donde se configura
    const visible = new Set([...o.visible, ...o.setupPending]);
    return { licensed: true, can: (id) => visible.has(id) };
  } catch {
    return { licensed: false, can: () => true };
  }
}

/**
 * Control de servidor de save / test / clear (antes de abrir la bóveda): la integración debe servir a una licencia ACTIVA o
 * pendiente de configurar de la empresa en curso. Ni la lista de la pantalla, ni `?servicio=`, ni tener datos ya guardados
 * dan derecho a gestionar; tampoco para quitar (clear): sin licencia habilitante para escribir, las tres acciones se deniegan.
 * Si no se pueden leer las licencias, se deniega (aquí no se abre por defecto).
 */
async function assertManageable(providerId: string): Promise<void> {
  const p = getProvider(providerId);
  if (!p) throw new TRPCError({ code: "BAD_REQUEST", message: "Proveedor desconocido" });
  let w: VisibilityInput;
  try {
    const access = getCapabilityAccess();
    const o = buildSubscriptionOverview({ mode: getTenantMode(), enforcing: access.enforcing(), grants: await access.list(), now: access.currentTime() });
    if (o.licensing !== "capabilities") return; // sin licencias por capacidad: como siempre
    const active = new Set([...o.visible.filter((c) => !o.readOnly.includes(c)), ...o.setupPending]);
    w = { licensed: true, can: (id) => active.has(id) };
  } catch {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "No se pudo verificar la licencia. Inténtalo de nuevo en unos minutos." });
  }
  if (integrationWritable(p, w)) return;
  throw new TRPCError({ code: "FORBIDDEN", message: "Tu licencia actual no incluye esta integración." });
}

/** Guarda ajustes de tema YA validados con `cleanThemeValues` (los usa `themeSave` y las herramientas de agentes de Studio, ES-049). */
export async function persistThemeValues(clean: Record<string, string>, executor?: NonNullable<Awaited<ReturnType<typeof getDb>>>): Promise<string[]> {
  const db = executor ?? (await getDb());
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de datos no disponible" });
  for (const [k, v] of Object.entries(clean)) {
    await db.execute(sql`INSERT INTO system_settings (${sql.raw("`key`")}, value, category, label) VALUES (${k}, ${v}, 'theme', ${THEME_LABEL[k] ?? k})
      ON DUPLICATE KEY UPDATE value = VALUES(value)`);
    // ES-001: el logotipo del panel solo expone una dirección de imagen; se marca público para que el panel y el acceso lo lean
    if (k === "panel_logo_url") await db.execute(sql`UPDATE system_settings SET is_public = 1 WHERE ${sql.raw("`key`")} = ${k}`);
  }
  invalidateConfigCache();
  return Object.keys(clean);
}

export const integrationsRouter = router({
  /** Identidad corporativa pública (marca, logotipo, colores, tipografía). */
  themeGet: adminProcedure.query(async () => {
    const out: Record<string, string> = {};
    for (const k of THEME_KEYS) out[k] = await getSystemSetting(k, "");
    // En multiempresa el tema público usa `brand_*_color` cuando falta `theme_*`: se muestra lo que se ve
    if (isMultiTenant()) for (const [k, alt] of Object.entries(COLOR_FALLBACK)) if (!out[k]) out[k] = await getSystemSetting(alt, "");
    return out;
  }),

  themeSave: adminProcedure
    .input(z.object({ values: z.record(z.string().max(64), z.string().max(2000)) }))
    .mutation(async ({ ctx, input }) => {
      let clean: Record<string, string>;
      try {
        clean = cleanThemeValues(input.values);
      } catch (e) {
        if (e instanceof ThemeValueError) throw new TRPCError({ code: "BAD_REQUEST", message: `${THEME_LABEL[e.key] ?? e.key}: ${e.message}` });
        throw e;
      }
      const saved = await persistThemeValues(clean);
      console.warn(JSON.stringify({ ctx: "Theme", event: "saved", fields: saved, user: ctx.user.id }));
      return { saved };
    }),
  available: adminProcedure.query(() => ({ available: isMultiTenant() })),

  /** Integraciones que le sirven a la empresa, agrupadas, con textos para no técnicos y su estado real. */
  list: adminProcedure.query(async () => {
    requireMulti();
    const [statuses, visibility, health] = await Promise.all([
      getVault().status(),
      integrationVisibility(),
      integrationHealth().catch(() => ({ available: false, providers: [] })),
    ]);
    return panelIntegrations(statuses, visibility, health.providers);
  }),

  save: adminProcedure
    .input(z.object({ provider: providerSchema, values: z.record(z.string().max(64), z.string().max(8000)) })) // cada campo tiene su límite (fieldProblems)
    .mutation(async ({ ctx, input }) => {
      requireMulti();
      await assertManageable(input.provider);
      const provider = getProvider(input.provider)!;
      // Avisos en español con el nombre que ve el usuario (la bóveda vuelve a validar al guardar)
      const problems = fieldProblems(provider, input.values);
      // Los campos que gestiona una pantalla propia (tokens generados, marcas de comprobación) no se escriben desde aquí
      if (Object.keys(input.values).some((k) => provider.fields.find((f) => f.key === k)?.panel?.hidden)) problems.push("Hay un dato que no se puede cambiar desde aquí.");
      if (problems.length) throw new TRPCError({ code: "BAD_REQUEST", message: problems.join(" ") });
      try {
        const r = await getVault().save(input.provider, input.values, `user:${ctx.user.id}`);
        // Auditoría sin valores: solo qué proveedor y qué campos
        console.warn(JSON.stringify({ ctx: "Integrations", event: "saved", provider: input.provider, fields: r.saved, user: ctx.user.id }));
        return r;
      } catch (e) {
        throw new TRPCError({ code: "BAD_REQUEST", message: e instanceof Error ? e.message : "Error" });
      }
    }),

  /** WhatsApp se desconecta antes en Meta; si Meta no lo confirma, no se borra nada. `force` borra solo en Elephant. */
  clear: adminProcedure.input(z.object({ provider: providerSchema, force: z.boolean().optional() })).mutation(async ({ ctx, input }) => {
    requireMulti();
    await assertManageable(input.provider);
    // Las claves de Zadarma las gestiona Telefonía: borrarlas aquí dejaría la cuenta «activa» sin claves.
    if (input.provider === "zadarma") throw new TRPCError({ code: "BAD_REQUEST", message: "Las claves de Zadarma se gestionan desde Telefonía › «Desconectar la cuenta»." });
    if (input.provider === "zadarma_sip") throw new TRPCError({ code: "BAD_REQUEST", message: "Las credenciales SIP se gestionan desde Telefonía › Voz con IA › «Quitar credenciales SIP»." });
    const whatsapp = input.provider === WHATSAPP_PROVIDER ? await disconnectWhatsapp(disconnectDeps(), { force: input.force }) : null;
    if (!whatsapp) await getVault().clear(input.provider);
    const ok = whatsapp?.ok ?? true;
    console.warn(JSON.stringify({ ctx: "Integrations", event: ok ? "cleared" : "disconnect_pending", provider: input.provider, ...(whatsapp ? { meta: whatsapp.meta } : {}), user: ctx.user.id }));
    return { ok, whatsapp };
  }),

  test: adminProcedure.input(z.object({ provider: providerSchema })).mutation(async ({ ctx, input }) => {
    requireMulti();
    await assertManageable(input.provider);
    const values = await getVault().resolve(input.provider);
    const r = await testProvider(input.provider, values);
    // El resultado queda registrado (sin secretos) y se ve también en la ficha de la empresa del plano de control
    if (r.outcome && r.outcome !== "unsupported") await recordCheck(input.provider, r.outcome, r.message, `user:${ctx.user.id}`).catch(() => undefined);
    // Postmark propio: solo se usa tras una comprobación correcta de este token y flujo
    if (input.provider === POSTMARK_PROVIDER_ID) await setPostmarkVerification(values, r.ok, `user:${ctx.user.id}`).catch(() => undefined);
    return r;
  }),

  /** Estado real (última comprobación, sincronización, error e incidencias) de cada integración. */
  health: adminProcedure.query(async () => {
    requireMulti();
    return integrationHealth();
  }),
});
