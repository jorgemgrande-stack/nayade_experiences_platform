/**
 * Revisión del catálogo del 09/12/2026 — portada de Elephant Academy (`connect-academy`).
 *
 * Sube al almacén de imágenes del marketplace los tres recortes de la imagen entregada por Dirección (tarjeta, cabecera y cabecera
 * móvil, como Elephant Campaigns) y los referencia en `commercial.media` de la ficha, por el flujo normal del CRM (guardar y
 * publicar, con autor e historial).
 *
 * Alcance cerrado: SOLO `commercial.media.card` y `commercial.media.hero`. No toca textos, estado, precios, licencias ni ningún
 * otro producto. Se respeta una portada que ya exista y un borrador pendiente de otra persona. Simulación salvo `apply`.
 * Para revertir: restaurar la versión anterior de la ficha en el CRM y publicar (las imágenes subidas se quedan sin uso).
 */
import crypto from "node:crypto";
import { ACADEMY_COVER_ALT, ACADEMY_COVER_ALT_MOBILE, ACADEMY_COVER_WEBP_BASE64 } from "./academyCoverData";
import { ACADEMY_KEY } from "./review20261129academy";
import { productDraft } from "../web/schemas";
import { mediaUrl, type MediaService } from "../web/media";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";

export const REVIEW_ID_2026_12_09_ACADEMY_COVER = "revision-catalogo-2026-12-09-academy-portada";
/** Origen público del plano de control: el de todas las URLs de imágenes ya publicadas. */
export const MEDIA_PUBLIC_BASE = "https://admin.bigelephant.es";

export interface AcademyCoverReport {
  apply: boolean;
  before: string;
  images: Record<"card" | "hero" | "mobile", { id: string; bytes: number }>;
  uploaded: string[];
  published: string[];
  conflicts: string[];
}

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex").slice(0, 32);

export async function applyAcademyCover(svc: WebAdminService, store: WebStore, media: MediaService, o: { apply?: boolean; author: string; base?: string }): Promise<AcademyCoverReport> {
  const base = o.base ?? MEDIA_PUBLIC_BASE;
  const data = { card: Buffer.from(ACADEMY_COVER_WEBP_BASE64.card, "base64"), hero: Buffer.from(ACADEMY_COVER_WEBP_BASE64.hero, "base64"), mobile: Buffer.from(ACADEMY_COVER_WEBP_BASE64.mobile, "base64") };
  const r: AcademyCoverReport = {
    apply: !!o.apply,
    before: "",
    images: { card: { id: sha(data.card), bytes: data.card.length }, hero: { id: sha(data.hero), bytes: data.hero.length }, mobile: { id: sha(data.mobile), bytes: data.mobile.length } },
    uploaded: [],
    published: [],
    conflicts: [],
  };
  const cur = await store.getEntry("product", ACADEMY_KEY);
  if (!cur || cur.publication !== "published") {
    r.before = cur ? `${cur.publication}` : "ausente";
    r.conflicts.push(`${ACADEMY_KEY}: la ficha no está publicada; no se sube la portada`);
    return r;
  }
  if (cur.draftVersion !== cur.publishedVersion) {
    r.before = `borrador pendiente v${cur.draftVersion} (publicado v${cur.publishedVersion}) de «${cur.updatedBy}»`;
    r.conflicts.push(`${ACADEMY_KEY}: tiene un borrador pendiente de «${cur.updatedBy}»; no se sobrescribe ni se publica`);
    return r;
  }
  const draft = productDraft.parse(cur.draft);
  const have = draft.commercial?.media;
  r.before = have?.card || have?.hero ? "con portada" : "sin portada";
  if (have?.card || have?.hero) {
    r.conflicts.push(`${ACADEMY_KEY}: ya tiene portada (${[have.card && "tarjeta", have.hero && "cabecera"].filter(Boolean).join(" y ")}); se respeta`);
    return r;
  }
  if (!o.apply) return r;

  const up = async (buf: Buffer, alt: string) => {
    const { media: m, created } = await media.upload({ data: buf, alt, author: o.author });
    if (created) r.uploaded.push(m.id);
    return mediaUrl(base, m.id, "w1600.webp");
  };
  const card = await up(data.card, ACADEMY_COVER_ALT);
  const hero = await up(data.hero, ACADEMY_COVER_ALT);
  const mobile = await up(data.mobile, ACADEMY_COVER_ALT_MOBILE);
  const next = productDraft.parse({ ...draft, commercial: { ...draft.commercial, media: { ...(draft.commercial?.media ?? {}), card: { src: card, alt: ACADEMY_COVER_ALT }, hero: { src: hero, alt: ACADEMY_COVER_ALT, mobileSrc: mobile } } } });
  // Barrera: solo puede cambiar `commercial.media`
  const strip = (d: typeof next) => JSON.stringify({ ...d, commercial: { ...d.commercial, media: undefined } });
  if (strip(next) !== strip(draft)) {
    r.conflicts.push(`${ACADEMY_KEY}: la portada cambiaría campos fuera de la imagen; no se guarda`);
    return r;
  }
  const saved = await svc.save("product", ACADEMY_KEY, { draft: next, expectedVersion: cur.draftVersion }, o.author);
  await svc.publish("product", ACADEMY_KEY, saved.draftVersion, o.author);
  r.published.push(`product:${ACADEMY_KEY}`);
  return r;
}
