/** ES-024 — Páginas huérfanas de la empresa en curso (solo lectura: publicadas a las que no lleva ningún enlace). */
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { staticPages, menuItems } from "../drizzle/schema";
import { collectInternalLinks, findOrphans } from "../shared/studio/orphans";
import { isLegalPageSlug } from "../shared/tenantNav";
import { isCollectionTemplateSlug } from "../shared/studio/collections";

const MAX_PAGES = 500;

export async function listOrphanPages(): Promise<{ orphans: string[]; checked: number; truncated: boolean }> {
  const d = await getDb();
  if (!d) return { orphans: [], checked: 0, truncated: false };
  const { getHomeSlug, getPublishedBlocks } = await import("./pageBuilderDb");
  const [rows, menu, home] = await Promise.all([
    d.select({ slug: staticPages.slug }).from(staticPages).where(eq(staticPages.isPublished, true)).limit(MAX_PAGES + 1),
    d.select({ url: menuItems.url }).from(menuItems).where(eq(menuItems.isActive, true)),
    getHomeSlug(),
  ]);
  const truncated = rows.length > MAX_PAGES;
  const pages = rows.slice(0, MAX_PAGES).filter((p) => !isCollectionTemplateSlug(p.slug));
  const linksByPage: Record<string, Set<string>> = {};
  for (const p of pages) {
    const blocks = await getPublishedBlocks(p.slug).catch(() => null);
    linksByPage[p.slug] = blocks ? collectInternalLinks(blocks) : new Set();
  }
  const orphans = findOrphans({ pages, home, menuUrls: menu.map((m) => m.url ?? ""), linksByPage, exempt: isLegalPageSlug });
  return { orphans, checked: pages.length, truncated };
}
