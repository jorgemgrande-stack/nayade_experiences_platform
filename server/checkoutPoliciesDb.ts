/**
 * Versión publicada, en un idioma, de un texto legal de la empresa (shared/checkoutPolicies.ts). Lee lo mismo que sirve
 * la página pública: la traducción validada del idioma o, sin ella, la página principal.
 */
import { createHash } from "crypto";
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { staticPages } from "../drizzle/schema";
import type { CheckoutConfig } from "../shared/checkoutExtras";
import { localizedPolicyUrl, ownPolicyPath, POLICY_KINDS, policyUrlOf, type PolicyKind, type ShownPolicy } from "../shared/checkoutPolicies";

const versionOf = (content: unknown) => createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16);

/** Texto de `path` para un comprador en `locale`. `null`: no es una página de la web (se enlaza lo configurado). */
export async function resolvePolicy(configured: string, path: string, locale: string): Promise<ShownPolicy | null> {
  const [{ resolveRequest }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
  const r = await resolveRequest(sqlI18nRepo(), path, "");
  if (r.kind !== "page") return null;
  const wanted = locale.split("-")[0].toLowerCase();
  const target = r.seo.alternates.find((a) => a.hreflang !== "x-default" && a.hreflang.split("-")[0].toLowerCase() === wanted);
  const href = target ? new URL(target.href, "https://web.invalid").pathname : path;
  const t = await resolveRequest(sqlI18nRepo(), href, "");
  if (t.kind !== "page") return null;
  let content: unknown;
  let shownLocale = t.seo.htmlLang;
  if (t.prefixed && t.decision.kind === "translated" && t.page) {
    content = t.page;
    shownLocale = t.locale;
  } else {
    const db = await getDb();
    if (!db) return null;
    const { resolvePublicSlug, getPublishedBlocks } = await import("./pageBuilderDb");
    const slug = await resolvePublicSlug(t.principalSlug);
    const [row] = await db.select().from(staticPages).where(eq(staticPages.slug, slug)).limit(1);
    if (!row || !row.isPublished) return null;
    content = { title: row.title, content: row.content, blocks: await getPublishedBlocks(row.slug) };
  }
  return { url: localizedPolicyUrl(configured, href), version: versionOf(content), locale: shownLocale };
}

/** Los textos configurados que son páginas de la propia web, tal como los ve un comprador en `locale`. */
export async function shownPolicies(cfg: CheckoutConfig, locale: string, origin: string): Promise<Partial<Record<PolicyKind, ShownPolicy>>> {
  const out: Partial<Record<PolicyKind, ShownPolicy>> = {};
  const { isMultiTenant } = await import("./_core/tenant");
  if (!isMultiTenant()) return out;
  for (const kind of POLICY_KINDS) {
    const configured = policyUrlOf(cfg, kind);
    const path = ownPolicyPath(configured, origin);
    if (!path) continue;
    const shown = await resolvePolicy(configured, path, locale).catch((e) => {
      console.error("[Checkout] No se pudo resolver el texto legal:", (e as Error).message);
      return null;
    });
    if (shown) out[kind] = shown;
  }
  return out;
}
