import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { eq, desc, and, like, gte, lte, inArray } from "drizzle-orm";
import { router, permissionProcedure, protectedProcedure, publicProcedure } from "../_core/trpc";
import { getDb } from "../db";
import { featureFlags, systemSettings, configChangeLogs } from "../../drizzle/schema";
import { invalidateConfigCache } from "../config";
import type { User } from "../../drizzle/schema";
import { brandName, formatLegalAddress, tenantFiscalIdentity } from "../tenantBrand";
import { getLegalCompanySettings } from "../invoiceHtml";
import { isMultiTenant } from "../_core/tenant";
import { warmTenantIdentity } from "../_core/tenantIdentity";
import { INSTALL_MODE_SETTING } from "../../shared/adminNav";
import { assertFiscalSettingValue } from "../fiscalSettingsValidation";
import { ADMIN2_OFF_VALUE, ADMIN2_ON_VALUE, ADMIN2_PILOT_MARKER_KEY, ADMIN2_SETTING_KEY, admin2CanEnable, admin2EffectiveSetting, isAdmin2GloballyOff } from "../../shared/admin2";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de datos no disponible" });
  return db;
}

// RBAC-aware procedures. Fallback: users.role === "admin".
const settingsViewProc     = permissionProcedure("settings.view",     ["admin"]);
const settingsManageProc   = permissionProcedure("settings.manage",   ["admin"]);
const settingsAdvancedProc = permissionProcedure("settings.advanced", ["admin"]);

// ─── Validation ───────────────────────────────────────────────────────────────

function validateSettingValue(key: string, value: string, valueType: string): void {
  if (!value.trim()) return; // blank = clear the setting, always valid

  if (valueType === "number") {
    const n = Number(value);
    if (isNaN(n)) throw new TRPCError({ code: "BAD_REQUEST", message: "El valor debe ser numérico" });
    if (n < 0)   throw new TRPCError({ code: "BAD_REQUEST", message: "El valor debe ser positivo (≥ 0)" });
  }

  if (valueType === "boolean") {
    if (value !== "true" && value !== "false")
      throw new TRPCError({ code: "BAD_REQUEST", message: 'El valor debe ser "true" o "false"' });
  }

  if (valueType === "string") {
    // Email fields
    if (key.startsWith("email_") && key !== "email_from_name") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value))
        throw new TRPCError({ code: "BAD_REQUEST", message: "Dirección de email inválida" });
    }

    // Web URL (must be a full URL)
    if (key === "brand_website_url") {
      try { new URL(value.startsWith("http") ? value : `https://${value}`); }
      catch { throw new TRPCError({ code: "BAD_REQUEST", message: "URL inválida" }); }
    }

    // Domain (just a hostname, no path/port required)
    if (key === "brand_domain") {
      if (!/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z]{2,})+$/.test(value))
        throw new TRPCError({ code: "BAD_REQUEST", message: "Dominio inválido (ej: tuempresa.com)" });
    }

    // Hex color
    if (key.endsWith("_color")) {
      if (!/^#[0-9a-fA-F]{6}$/.test(value))
        throw new TRPCError({ code: "BAD_REQUEST", message: "Color inválido. Usa formato hexadecimal #RRGGBB" });
    }

    // NIF / CIF — 9 alphanumeric chars (strips hyphens/spaces)
    if (key === "brand_nif") {
      const normalized = value.replace(/[-\s]/g, "");
      if (!/^[A-Za-z0-9]{7,11}$/.test(normalized))
        throw new TRPCError({ code: "BAD_REQUEST", message: "NIF/CIF inválido (7–11 caracteres alfanuméricos)" });
    }
  }
}

// ─── Router ───────────────────────────────────────────────────────────────────

/** Ajustes que se pueden crear desde el panel al guardarlos por primera vez (lista cerrada; el resto exige que la fila exista). */
const OPTIONAL_SETTINGS: Record<string, string> = {
  contribution_signature: "Firma de los correos de aportaciones (español)",
  contribution_signature_de: "Firma de los correos de aportaciones (alemán)",
};

export const configRouter = router({
  // Public — no auth required. Returns only isPublic=true, isSensitive=false settings.
  // Safe to call from unauthenticated pages (sidebar, public branding).
  // Incluye siempre el modo de instalación (single/multi): el panel no debe confundir un fallo con el modo single.
  getPublicSettings: publicProcedure.query(async (): Promise<Record<string, string>> => {
    const install = { [INSTALL_MODE_SETTING]: isMultiTenant() ? "multi" : "single" };
    // Multiempresa: hasta que la empresa guarde su identidad, su nombre del registro (nunca el de otra)
    const withName = async (s: Record<string, string>): Promise<Record<string, string>> => {
      if (!isMultiTenant() || (s.brand_name ?? "").trim()) return s;
      await warmTenantIdentity().catch(() => undefined);
      const name = brandName().trim();
      return name ? { ...s, brand_name: name } : s;
    };
    try {
      const db = await getDb();
      if (!db) return withName({ ...install, [ADMIN2_SETTING_KEY]: admin2EffectiveSetting(undefined, isAdmin2GloballyOff(process.env)) });
      const rows = await db
        .select({ key: systemSettings.key, value: systemSettings.value })
        .from(systemSettings)
        .where(and(eq(systemSettings.isPublic, true), eq(systemSettings.isSensitive, false)));
      const all: Record<string, string> = Object.fromEntries(rows.map(r => [r.key, r.value ?? ""]));
      // Admin 2.0 es la interfaz predeterminada de toda empresa: solo cuenta un apagado explícito (de la empresa o global)
      const globalOff = isAdmin2GloballyOff(process.env);
      all[ADMIN2_SETTING_KEY] = admin2EffectiveSetting(all[ADMIN2_SETTING_KEY], globalOff);
      if (!globalOff) all[ADMIN2_PILOT_MARKER_KEY] = "1";
      return withName({ ...all, ...install });
    } catch {
      return { ...install, [ADMIN2_SETTING_KEY]: admin2EffectiveSetting(undefined, isAdmin2GloballyOff(process.env)) };
    }
  }),

  /**
   * Datos de la empresa en curso para tickets y documentos impresos (nombre, razón social, NIF, dirección, web y
   * logotipo): lo que ya figura en cualquier ticket. Para cualquier usuario del panel. Vacío si no está configurado:
   * nunca los de otra empresa.
   */
  ticketHeader: protectedProcedure.query(async () => {
    const keys = ["brand_name", "site_legal_name", "brand_nif", "brand_address", "site_legal_city", "brand_website_url", "brand_logo_url"];
    const db = await getDb();
    const rows = db ? await db.select({ key: systemSettings.key, value: systemSettings.value }).from(systemSettings).where(inArray(systemSettings.key, keys)) : [];
    const v = (k: string) => (rows.find((r) => r.key === k)?.value ?? "").trim() || null;
    // Multiempresa: lo que falte, de la identidad de la empresa en el registro (nunca respaldos de otra)
    if (isMultiTenant()) await warmTenantIdentity().catch(() => undefined);
    const fiscal = isMultiTenant() ? tenantFiscalIdentity() : null;
    // Emisor: la misma fuente única que la factura. Sin datos, vacío (nunca un domicilio fijo).
    const legal = await getLegalCompanySettings().catch(() => null);
    return {
      name: v("brand_name") ?? (isMultiTenant() ? brandName() || null : null),
      legalName: legal?.name.trim() || v("site_legal_name") || fiscal?.legalName || null,
      taxId: legal?.cif.trim() || v("brand_nif") || fiscal?.taxId || null,
      fiscalAddress: (legal ? formatLegalAddress(legal).trim() : "") || null,
      address: v("brand_address") ?? fiscal?.address ?? null,
      city: v("site_legal_city"),
      website: v("brand_website_url"),
      logoUrl: v("brand_logo_url"),
    };
  }),

  listFeatureFlags: settingsAdvancedProc.query(async () => {
    const db = await requireDb();
    return db.select().from(featureFlags).orderBy(featureFlags.module, featureFlags.key);
  }),

  listSystemSettings: settingsViewProc.query(async () => {
    const db = await requireDb();
    const rows = await db.select().from(systemSettings).orderBy(systemSettings.category, systemSettings.key);
    return rows.map(r => ({
      ...r,
      value: r.isSensitive ? null : r.value,
    }));
  }),

  updateFeatureFlag: settingsAdvancedProc
    .input(z.object({
      key: z.string(),
      enabled: z.boolean(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await requireDb();
      const [old] = await db.select({ enabled: featureFlags.enabled })
        .from(featureFlags)
        .where(eq(featureFlags.key, input.key))
        .limit(1);
      if (!old) throw new TRPCError({ code: "NOT_FOUND", message: "Flag no encontrado" });

      await db.update(featureFlags)
        .set({ enabled: input.enabled })
        .where(eq(featureFlags.key, input.key));

      const user = ctx.user as User;
      await db.insert(configChangeLogs).values({
        entityType: "feature_flag",
        key: input.key,
        oldValue: String(old.enabled),
        newValue: String(input.enabled),
        changedById: user.id,
        changedByName: user.name ?? user.email ?? "Admin",
      });

      invalidateConfigCache();
      return { ok: true };
    }),

  /** Ocultar la web de la empresa a los buscadores (robots.txt, sitemap y noindex). */
  getSearchIndexing: settingsViewProc.query(async () => {
    const { searchIndexingOff } = await import("../searchIndexing");
    return { off: await searchIndexingOff(), available: isMultiTenant() };
  }),
  setSearchIndexing: settingsManageProc
    .input(z.object({ off: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      if (!isMultiTenant()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Solo disponible en la web de cada empresa" });
      const { setSearchIndexingOff } = await import("../searchIndexing");
      const user = ctx.user as User;
      return setSearchIndexingOff(input.off, { id: user.id, name: user.name ?? user.email ?? "Admin" });
    }),

  /**
   * Big Elephant Admin 2.0: enciende o apaga la interfaz nueva del administrador para TODA la empresa. Es solo presentación:
   * guarda el ajuste público `admin_ui_version` (se crea la primera vez; sin migración) y lo deja en el historial de
   * cambios. Apagarlo lo vacía; no se pierde ningún dato. Cada persona puede además fijar su preferencia en su navegador.
   */
  setAdminUiVersion: settingsManageProc
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      if (input.enabled && !admin2CanEnable(isAdmin2GloballyOff(process.env))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "La interfaz nueva está desactivada de forma global por contingencia: no se puede activar en esta empresa hasta que se levante." });
      }
      const db = await requireDb();
      const value = input.enabled ? ADMIN2_ON_VALUE : ADMIN2_OFF_VALUE;
      const [old] = await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, ADMIN2_SETTING_KEY)).limit(1);
      if (old) {
        await db.update(systemSettings).set({ value, isPublic: true, isSensitive: false }).where(eq(systemSettings.key, ADMIN2_SETTING_KEY));
      } else {
        await db.insert(systemSettings).values({ key: ADMIN2_SETTING_KEY, value, valueType: "string", category: "ui", label: "Interfaz del administrador (Admin 2.0)", isSensitive: false, isPublic: true } as typeof systemSettings.$inferInsert).onDuplicateKeyUpdate({ set: { value, isPublic: true, isSensitive: false } });
      }
      const user = ctx.user as User;
      await db.insert(configChangeLogs).values({
        entityType: "system_setting",
        key: ADMIN2_SETTING_KEY,
        oldValue: old?.value ?? null,
        newValue: value,
        changedById: user.id,
        changedByName: user.name ?? user.email ?? "Admin",
      });
      invalidateConfigCache();
      return { ok: true, enabled: input.enabled };
    }),

  updateSystemSetting: settingsManageProc
    .input(z.object({
      key: z.string(),
      value: z.string(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await requireDb();
      const findRow = async () => (await db
        .select({ isSensitive: systemSettings.isSensitive, value: systemSettings.value, valueType: systemSettings.valueType })
        .from(systemSettings)
        .where(eq(systemSettings.key, input.key))
        .limit(1))[0];
      let row = await findRow();
      // Firma de los correos de aportaciones: ajuste opcional que las empresas ya aprovisionadas no traen; se crea vacío al guardarlo
      if (!row && Object.prototype.hasOwnProperty.call(OPTIONAL_SETTINGS, input.key)) {
        await db.insert(systemSettings).values({ key: input.key, value: "", valueType: "string", category: "email", label: OPTIONAL_SETTINGS[input.key], isSensitive: false, isPublic: false } as typeof systemSettings.$inferInsert).onDuplicateKeyUpdate({ set: { label: OPTIONAL_SETTINGS[input.key] } });
        row = await findRow();
      }
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Configuración no encontrada" });
      if (row.isSensitive) throw new TRPCError({ code: "FORBIDDEN", message: "Este ajuste es sensible y no puede modificarse desde el panel" });

      validateSettingValue(input.key, input.value, row.valueType);
      // NIF/CIF, código postal, correo, teléfono e IBAN de las facturas: las mismas reglas que «Datos de la empresa»
      await assertFiscalSettingValue(input.key, input.value, { stored: row.value ?? "" });

      await db.update(systemSettings)
        .set({ value: input.value })
        .where(eq(systemSettings.key, input.key));

      const user = ctx.user as User;
      await db.insert(configChangeLogs).values({
        entityType: "system_setting",
        key: input.key,
        oldValue: row.value ?? null,
        newValue: input.value,
        changedById: user.id,
        changedByName: user.name ?? user.email ?? "Admin",
      });

      invalidateConfigCache();
      return { ok: true };
    }),

  listChangeLogs: settingsViewProc
    .input(z.object({
      limit:         z.number().min(1).max(200).default(50),
      key:           z.string().optional(),
      entityType:    z.enum(["feature_flag", "system_setting"]).optional(),
      changedByName: z.string().optional(),
      dateFrom:      z.string().optional(),
      dateTo:        z.string().optional(),
    }).optional())
    .query(async ({ input }) => {
      const db = await requireDb();

      const conditions = [];
      if (input?.key)           conditions.push(like(configChangeLogs.key, `%${input.key}%`));
      if (input?.entityType)    conditions.push(eq(configChangeLogs.entityType, input.entityType));
      if (input?.changedByName) conditions.push(like(configChangeLogs.changedByName!, `%${input.changedByName}%`));
      if (input?.dateFrom)      conditions.push(gte(configChangeLogs.changedAt, new Date(input.dateFrom)));
      if (input?.dateTo) {
        const to = new Date(input.dateTo);
        to.setHours(23, 59, 59, 999);
        conditions.push(lte(configChangeLogs.changedAt, to));
      }

      return db.select()
        .from(configChangeLogs)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(configChangeLogs.changedAt))
        .limit(input?.limit ?? 50);
    }),
});
