/**
 * studioChromeDraft.* — borrador privado de «Cabecera y pie» (Elephant Studio). Solo administración.
 *
 * Los cambios que hace Studio (ajustes, partes del lienzo y menús) entran por aquí: si hay borrador van a él y, si no,
 * se publican al momento como siempre (mismas funciones que `integrations.themeSave` y `cms.*MenuItem`). La lectura con
 * el borrador aplicado es solo para la vista previa y el lienzo; la web pública no usa este router.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { isMultiTenant } from "../_core/tenant";
import { corporateAgentAllow } from "../internalTenants/studioPermissions";
import { getSystemSetting } from "../config";
import { buildTheme, cleanThemeValues, PUBLIC_THEME_KEYS, ThemeValueError } from "../_core/theme";
import { CHROME_DRAFT_KEYS, MENU_ZONES } from "../../shared/studio/chromeDraft";
import { chromeGlobalKeys } from "../../shared/studio/chromeAdvanced";
import type { PageBlock } from "../../shared/pageBlocks";
import {
  ChromeDraftError, ChromeDraftStale, createChromeMenuItem, deleteChromeMenuItem, discardChromeDraft, draftOverrides, effectiveMenu, publishChromeDraft,
  readChromeDraft, reorderChromeMenuItems, saveChromeValues, startChromeDraft, updateChromeMenuItem,
} from "../studioChromeDraftDb";
import { THEME_LABEL } from "./integrations";

const zone = z.enum(["header", "footer"]);
const target = z.enum(["_self", "_blank"]);
/** Obligatorio en toda escritura: el borrador que veía quien guarda (`startedAt`), o null si no había */
const expectedDraft = z.string().max(40).nullable();
/** El ancho de la columna `menu_items.url` */
const menuUrl = z.string().max(512).nullable().optional();

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ThemeValueError) throw new TRPCError({ code: "BAD_REQUEST", message: `${THEME_LABEL[e.key] ?? e.key}: ${e.message}` });
    if (e instanceof ChromeDraftStale) throw new TRPCError({ code: "CONFLICT", message: e.message });
    if (e instanceof ChromeDraftError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    throw e;
  }
}

const liveChromeValues = async () => Object.fromEntries(await Promise.all(CHROME_DRAFT_KEYS.map(async (k) => [k, await getSystemSetting(k, "")] as const)));

/** Estado para el editor: si hay borrador, qué cambia y los valores con él aplicado. */
async function state() {
  const draft = await readChromeDraft();
  if (!draft) return { active: false as const };
  const values = draftOverrides(draft, await liveChromeValues());
  return { active: true as const, startedAt: draft.startedAt, values, changedSettings: Object.keys(values).length, changedMenus: MENU_ZONES.filter((z) => draft.menus[z]) };
}

/** Cabecera y pie con el borrador aplicado, con las mismas reglas que la web pública. */
async function preview(locale: string | undefined) {
  const draft = await readChromeDraft();
  if (!draft) return { active: false as const };
  const multi = isMultiTenant();
  const values: Record<string, string> = Object.fromEntries(await Promise.all(PUBLIC_THEME_KEYS.map(async (k) => [k, await getSystemSetting(k, "")] as const)));
  Object.assign(values, draftOverrides(draft, values));
  const t = buildTheme((k) => values[k] || undefined, { multi });
  let chromeBlocks: Record<string, PageBlock[]> | null = null;
  const keys = t.neutralSite ? chromeGlobalKeys(t.siteUi?.chrome) : [];
  if (keys.length) {
    const { resolvePublicGlobals } = await import("../studioGlobalBlocksSqlRepo");
    chromeBlocks = {};
    for (const key of keys.slice(0, 20)) {
      const flat = await resolvePublicGlobals([{ id: `chrome-${key}`.slice(0, 64), type: "global_ref", data: { globalKey: key, accent: "auto" } } as PageBlock]);
      if (flat?.length) chromeBlocks[key] = flat;
    }
  }
  const theme = { header: t.header, footer: t.footer, finish: t.finish, appearance: t.appearance, chromeParts: t.chromeParts, backToTop: t.backToTop, siteUi: t.siteUi, chromeBlocks };
  let header = await effectiveMenu("header", draft);
  let footer = await effectiveMenu("footer", draft);
  let footerText: string | null = t.footer.text;
  if (locale && multi) {
    const [{ localizeMenu, getI18nConfig }, { sqlI18nRepo }] = await Promise.all([import("../i18nService"), import("../i18nSqlRepo")]);
    const repo = sqlI18nRepo();
    const cfg = await getI18nConfig(repo);
    const loc = locale.toLowerCase();
    header = await localizeMenu(repo, header, loc, { includeDrafts: true });
    footer = await localizeMenu(repo, footer, loc, { includeDrafts: true });
    if (loc !== cfg.defaultLocale) {
      const row = (await repo.listContentTranslations("setting", loc, false)).find((x) => x.entityKey === "site_footer_text");
      footerText = (row?.fields.value ?? "").replace(/[<>]/g, "").trim().slice(0, 240) || null;
    }
  }
  return { active: true as const, theme, header, footer, footerText };
}

export const studioChromeDraftRouter = router({
  state: adminProcedure.query(state),
  preview: adminProcedure.input(z.object({ locale: z.string().max(35).optional() }).optional()).query(({ input }) => preview(input?.locale)),
  menu: adminProcedure.input(z.object({ zone })).query(({ input }) => effectiveMenu(input.zone)),

  start: adminProcedure.mutation(async ({ ctx }) => {
    await call(() => startChromeDraft(ctx.user.id));
    console.warn(JSON.stringify({ ctx: "ChromeDraft", event: "started", user: ctx.user.id }));
    return state();
  }),

  discard: adminProcedure.input(z.object({ expectedDraft })).mutation(async ({ ctx, input }) => {
    await call(() => discardChromeDraft(input.expectedDraft));
    console.warn(JSON.stringify({ ctx: "ChromeDraft", event: "discarded", user: ctx.user.id }));
    return state();
  }),

  publish: adminProcedure.input(z.object({ expectedDraft })).mutation(async ({ ctx, input }) => {
    // Sesión corporativa: además del permiso de ajustes, el de publicar (como al cambiar un menú en vivo)
    const corp = (ctx as { corporate?: Parameters<typeof corporateAgentAllow>[0] }).corporate;
    if (!corporateAgentAllow(corp, "publish")) throw new TRPCError({ code: "FORBIDDEN", message: "Necesitas permiso de publicación" });
    const r = await call(() => publishChromeDraft(input.expectedDraft));
    console.warn(JSON.stringify({ ctx: "ChromeDraft", event: "published", fields: r.settings, menus: r.menus, user: ctx.user.id }));
    return r;
  }),

  /** Como `integrations.themeSave`, pero al borrador si lo hay. */
  save: adminProcedure
    .input(z.object({ expectedDraft, values: z.record(z.string().max(64), z.string().max(2000)) }))
    .mutation(async ({ ctx, input }) => {
      const r = await call(() => saveChromeValues(cleanThemeValues(input.values), input.expectedDraft));
      console.warn(JSON.stringify({ ctx: "Theme", event: r.draft ? "draft_saved" : "saved", fields: r.saved, user: ctx.user.id }));
      return r;
    }),

  createMenuItem: adminProcedure
    .input(z.object({ expectedDraft, label: z.string().min(1).max(128), url: menuUrl, parentId: z.number().nullable().optional(), target: target.default("_self"), sortOrder: z.number().default(0), isActive: z.boolean().default(true), menuZone: zone.default("header") }))
    .mutation(({ input }) => call(() => createChromeMenuItem(input, input.expectedDraft))),

  updateMenuItem: adminProcedure
    .input(z.object({ expectedDraft, id: z.number(), label: z.string().min(1).max(128).optional(), url: menuUrl, parentId: z.number().nullable().optional(), target: target.optional(), sortOrder: z.number().optional(), isActive: z.boolean().optional() }))
    .mutation(({ input }) => {
      const { id, expectedDraft: expected, ...patch } = input;
      return call(() => updateChromeMenuItem(id, patch, expected));
    }),

  deleteMenuItem: adminProcedure.input(z.object({ expectedDraft, id: z.number() })).mutation(({ input }) => call(() => deleteChromeMenuItem(input.id, input.expectedDraft))),

  reorderMenuItems: adminProcedure
    .input(z.object({ expectedDraft, items: z.array(z.object({ id: z.number(), sortOrder: z.number() })).max(200) }))
    .mutation(({ input }) => call(() => reorderChromeMenuItems(input.items, input.expectedDraft))),
});
