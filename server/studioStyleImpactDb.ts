/** ES-027 — Impacto del estilo global (solo lectura): contraste de la paleta guardada y uso del estilo en las páginas publicadas. */
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { staticPages } from "../drizzle/schema";
import { getSystemSetting } from "./config";
import { SITE_APPEARANCE_KEYS, parseSiteAppearance } from "../shared/siteAppearance";
import { paletteContrast, styleUsage, type ContrastRow, type StyleUsage } from "../shared/studio/styleImpact";
import { isCollectionTemplateSlug } from "../shared/studio/collections";

const MAX_PAGES = 500;

export async function readStyleImpact(): Promise<{ palette: ContrastRow[]; hasPalette: boolean; usage: StyleUsage; truncated: boolean }> {
  const values = await Promise.all(SITE_APPEARANCE_KEYS.map(async (k) => [k, await getSystemSetting(k, "")] as const));
  const appearance = parseSiteAppearance((k) => values.find(([key]) => key === k)?.[1] || undefined);
  const d = await getDb();
  const empty = styleUsage([]);
  if (!d) return { palette: paletteContrast(appearance), hasPalette: !!appearance, usage: empty, truncated: false };
  const { getPublishedBlocks } = await import("./pageBuilderDb");
  const rows = await d.select({ slug: staticPages.slug }).from(staticPages).where(eq(staticPages.isPublished, true)).limit(MAX_PAGES + 1);
  const pages = rows.slice(0, MAX_PAGES).filter((p) => !isCollectionTemplateSlug(p.slug));
  const loaded: Array<{ slug: string; blocks: unknown }> = [];
  for (const p of pages) loaded.push({ slug: p.slug, blocks: await getPublishedBlocks(p.slug).catch(() => null) });
  return { palette: paletteContrast(appearance), hasPalette: !!appearance, usage: styleUsage(loaded), truncated: rows.length > MAX_PAGES };
}
