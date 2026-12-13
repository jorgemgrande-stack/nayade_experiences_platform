/**
 * Botón flotante de WhatsApp: versión publicada (la que sirve la web) y borrador de Studio. «Guardar» solo escribe el
 * borrador; «Publicar» lo pasa a la web. Las páginas elegidas se guardan por su id y las rutas vigentes (de todos los
 * idiomas) se calculan al leer, así que renombrar una página no la deselecciona.
 */
import { localizedPath } from "../shared/i18n";
import { parseWhatsappButtonConfig, WHATSAPP_BUTTON_SETTING, type WhatsappButtonConfig } from "../shared/whatsappButton";
import { readSettings, upsertSettings } from "./setupWizardDb";

export const WHATSAPP_NUMBER_SETTING = "brand_whatsapp";
export const WHATSAPP_DRAFT_SETTING = "whatsapp_button_draft";

/** Lo que se guarda: sin rutas (se derivan de `pageIds`). El número solo va en el borrador si se cambió. */
type Stored = Omit<WhatsappButtonConfig, "pages">;
type Draft = { config: Stored; whatsapp?: string };

const stored = (c: WhatsappButtonConfig): Stored => {
  const { pages: _pages, ...rest } = parseWhatsappButtonConfig(JSON.stringify(c));
  return rest;
};

function parseDraft(raw: string | undefined): Draft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { config?: unknown; whatsapp?: unknown };
    if (!v?.config) return null;
    return { config: stored(parseWhatsappButtonConfig(JSON.stringify(v.config))), ...(typeof v.whatsapp === "string" ? { whatsapp: v.whatsapp } : {}) };
  } catch {
    return null;
  }
}

export async function readWhatsappState() {
  const s = await readSettings([WHATSAPP_NUMBER_SETTING, WHATSAPP_BUTTON_SETTING, WHATSAPP_DRAFT_SETTING]);
  const live = { config: parseWhatsappButtonConfig(s[WHATSAPP_BUTTON_SETTING]), whatsapp: (s[WHATSAPP_NUMBER_SETTING] ?? "").trim() };
  const draft = parseDraft(s[WHATSAPP_DRAFT_SETTING]);
  return {
    live,
    pending: !!draft,
    config: draft ? parseWhatsappButtonConfig(JSON.stringify(draft.config)) : live.config,
    whatsapp: draft?.whatsapp ?? live.whatsapp,
  };
}

const writeDraft = (value: string) =>
  upsertSettings([{ key: WHATSAPP_DRAFT_SETTING, value, label: "Borrador del botón flotante de WhatsApp", category: "web", valueType: "json" }]);

export async function saveWhatsappDraft(config: WhatsappButtonConfig, whatsapp: string): Promise<void> {
  const { live } = await readWhatsappState();
  const next = stored(config);
  const numberChanged = whatsapp !== live.whatsapp;
  // Igual que lo publicado: no queda nada pendiente
  if (!numberChanged && JSON.stringify(next) === JSON.stringify(stored(live.config))) return writeDraft("");
  await writeDraft(JSON.stringify({ config: next, ...(numberChanged ? { whatsapp } : {}) } satisfies Draft));
}

export const discardWhatsappDraft = () => writeDraft("");

export async function publishWhatsappDraft(): Promise<boolean> {
  const draft = parseDraft((await readSettings([WHATSAPP_DRAFT_SETTING]))[WHATSAPP_DRAFT_SETTING]);
  if (!draft) return false;
  await upsertSettings([
    ...(draft.whatsapp === undefined ? [] : [{ key: WHATSAPP_NUMBER_SETTING, value: draft.whatsapp, label: "WhatsApp de la empresa", category: "negocio" }]),
    { key: WHATSAPP_BUTTON_SETTING, value: JSON.stringify(draft.config), label: "Botón flotante de WhatsApp de la web", category: "web", valueType: "json" as const },
  ]);
  await writeDraft("");
  return true;
}

/** Rutas vigentes de las páginas elegidas, en todos los idiomas (la principal y cada traducción). */
export async function whatsappPagePaths(pageIds: number[]): Promise<string[]> {
  if (!pageIds.length) return [];
  const [{ listSitePages }, { sqlI18nRepo }, { getI18nConfig }] = await Promise.all([import("./pageBuilderDb"), import("./i18nSqlRepo"), import("./i18nService")]);
  const repo = sqlI18nRepo();
  const [cfg, pages, rows] = await Promise.all([getI18nConfig(repo), listSitePages(), repo.listPageTranslations({})]);
  const out = new Set<string>();
  for (const p of pages) {
    if (!pageIds.includes(p.id)) continue;
    const principal = p.isHome ? "/" : `/${p.slug}`;
    out.add(principal);
    out.add(localizedPath(principal, cfg.defaultLocale, cfg));
    for (const t of rows) {
      if (t.pageId !== p.id) continue;
      for (const slug of [t.slug, t.publishedSlug]) if (slug) out.add(localizedPath(p.isHome ? "/" : `/${slug}`, t.locale, cfg));
    }
  }
  return Array.from(out);
}

/** La configuración con sus rutas, solo si el alcance depende de ellas. */
export async function withWhatsappPaths<T extends WhatsappButtonConfig>(config: T): Promise<T> {
  return config.scope === "all" ? config : { ...config, pages: await whatsappPagePaths(config.pageIds) };
}
