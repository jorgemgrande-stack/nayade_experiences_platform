import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { reviews, reservations, bookings, type Review } from "../../drizzle/schema";
import { eq, and, desc, count, avg, or, gt, isNull, isNotNull } from "drizzle-orm";
import { legacyDb, legacyPool } from "../_core/legacyDb";

// Pool persistente top-level (1 sola conexión reutilizable). Antes,
// getDb() hacía `mysql.createConnection()` por cada petición y no la
// cerraba → leak garantizado: cada GET a una landing pública con
// reseñas acumulaba una conexión idle hasta el wait_timeout (8h) del
// servidor. Era la causa principal de los "Too many connections" en
// Railway. Conservamos la firma async de getDb() para no tocar callers.
const _pool = legacyPool();
const _db = legacyDb();

async function getDb() {
  return _db;
}

// ─── TIPOS ────────────────────────────────────────────────────────────────────

/** Tipos de reseña de producto/hotel/spa (los que admite el enumerado de la tabla). */
export type ProductEntityType = "hotel" | "spa" | "experience" | "pack" | "restaurant";
/** Con «site» (valor LÓGICO): opinión general del sitio. En la tabla es entityType 'experience' + entityId 0 + source no nulo. */
export type EntityType = ProductEntityType | "site";

/** Condición de las opiniones del sitio. Ningún producto real tiene id 0: las reseñas de producto nunca las ven. */
const isSiteReview = () => and(eq(reviews.entityType, "experience"), eq(reviews.entityId, 0), isNotNull(reviews.source));
/** Las reseñas de producto no llevan source: así se excluyen siempre las del sitio. */
const isProductReview = () => isNull(reviews.source);

/** Una reseña tal como la ve el panel: el tipo «site» se calcula a partir de la fila. */
export type AdminReview = Omit<Review, "entityType"> & { entityType: EntityType };
const withLogicalType = (r: Review): AdminReview => ({
  ...r,
  entityType: r.entityId === 0 && r.source != null ? "site" : r.entityType,
});

/** Lo único que la web pública ve de una opinión del sitio: nunca el correo ni el estado interno. */
export interface SiteReviewPublic {
  id: number;
  authorName: string;
  title: string | null;
  body: string;
  /** 0 = sin valoración (las opiniones históricas no la traen y no se inventa) */
  rating: number;
  /** Fecha de la opinión (YYYY-MM-DD) si se conoce */
  date: string | null;
  reply: string | null;
}

/** Idiomas en que se puede escribir una opinión del sitio. */
export const SITE_REVIEW_LOCALES = ["de", "es", "en"] as const;
export type SiteReviewLocale = (typeof SITE_REVIEW_LOCALES)[number];

export interface ReviewStats {
  totalReviews: number;
  averageRating: number;
  distribution: { stars: number; count: number; percentage: number }[];
}

// ─── HELPERS PÚBLICOS ─────────────────────────────────────────────────────────

/** Obtiene reseñas aprobadas para una entidad (hotel room type o spa treatment) */
export async function getPublicReviews(
  entityType: ProductEntityType,
  entityId: number,
  limit = 20,
  offset = 0
): Promise<{ reviews: Review[]; total: number }> {
  const db = await getDb();
  const [rows, countRows] = await Promise.all([
    db
      .select()
      .from(reviews)
      .where(
        and(
          eq(reviews.entityType, entityType),
          eq(reviews.entityId, entityId),
          eq(reviews.status, "approved"),
          isProductReview()
        )
      )
      .orderBy(desc(reviews.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ total: count() })
      .from(reviews)
      .where(
        and(
          eq(reviews.entityType, entityType),
          eq(reviews.entityId, entityId),
          eq(reviews.status, "approved"),
          isProductReview()
        )
      ),
  ]);

  return { reviews: rows, total: Number(countRows[0]?.total ?? 0) };
}

/** Calcula estadísticas de valoración para una entidad */
export async function getReviewStats(
  entityType: ProductEntityType,
  entityId: number
): Promise<ReviewStats> {
  const db = await getDb();
  const rows = await db
    .select({ rating: reviews.rating, cnt: count() })
    .from(reviews)
    .where(
      and(
        eq(reviews.entityType, entityType),
        eq(reviews.entityId, entityId),
        eq(reviews.status, "approved"),
        isProductReview()
      )
    )
    .groupBy(reviews.rating);

  const totalReviews = rows.reduce(
    (sum: number, r: { rating: number; cnt: unknown }) => sum + Number(r.cnt),
    0
  );
  const sumRatings = rows.reduce(
    (sum: number, r: { rating: number; cnt: unknown }) =>
      sum + r.rating * Number(r.cnt),
    0
  );
  const averageRating =
    totalReviews > 0 ? Math.round((sumRatings / totalReviews) * 10) / 10 : 0;

  const distribution = [5, 4, 3, 2, 1].map((stars) => {
    const found = rows.find(
      (r: { rating: number; cnt: unknown }) => r.rating === stars
    );
    const cnt = found ? Number(found.cnt) : 0;
    return {
      stars,
      count: cnt,
      percentage:
        totalReviews > 0 ? Math.round((cnt / totalReviews) * 100) : 0,
    };
  });

  return { totalReviews, averageRating, distribution };
}

/** Devuelve un mapa entityId → { avgRating, reviewCount } para todos los items de un tipo */
export async function getRatingsByEntityType(
  entityType: ProductEntityType
): Promise<Map<number, { avgRating: number; reviewCount: number }>> {
  const db = await getDb();
  const rows = await db
    .select({ entityId: reviews.entityId, cnt: count(), rating: reviews.rating })
    .from(reviews)
    .where(and(eq(reviews.entityType, entityType), eq(reviews.status, "approved"), isProductReview()))
    .groupBy(reviews.entityId, reviews.rating);

  const map = new Map<number, { sum: number; count: number }>();
  for (const row of rows) {
    const prev = map.get(row.entityId) ?? { sum: 0, count: 0 };
    map.set(row.entityId, {
      sum: prev.sum + row.rating * Number(row.cnt),
      count: prev.count + Number(row.cnt),
    });
  }

  const result = new Map<number, { avgRating: number; reviewCount: number }>();
  map.forEach(({ sum, count: cnt }, id) => {
    result.set(id, {
      avgRating: cnt > 0 ? Math.round((sum / cnt) * 10) / 10 : 0,
      reviewCount: cnt,
    });
  });
  return result;
}

/** Comprueba si un email tiene alguna reserva pagada o completada */
async function hasVerifiedBooking(db: Awaited<ReturnType<typeof getDb>>, email: string): Promise<boolean> {
  const normalizedEmail = email.toLowerCase().trim();

  const [paid, completed] = await Promise.all([
    db.select({ id: reservations.id }).from(reservations)
      .where(and(eq(reservations.customerEmail, normalizedEmail), eq(reservations.status, "paid")))
      .limit(1),
    db.select({ id: bookings.id }).from(bookings)
      .where(and(
        eq(bookings.clientEmail, normalizedEmail),
        or(eq(bookings.status, "confirmado"), eq(bookings.status, "completado"))
      ))
      .limit(1),
  ]);

  return paid.length > 0 || completed.length > 0;
}

/** Crea una nueva reseña (estado pending hasta que el admin la apruebe) */
export async function createReview(data: {
  entityType: ProductEntityType;
  entityId: number;
  authorName: string;
  authorEmail?: string;
  rating: number;
  title?: string;
  body: string;
  stayDate?: string;
}): Promise<Review> {
  const db = await getDb();

  const verified = data.authorEmail
    ? await hasVerifiedBooking(db, data.authorEmail)
    : false;

  const [result] = await db.insert(reviews).values({
    entityType: data.entityType,
    entityId: data.entityId,
    authorName: data.authorName,
    authorEmail: data.authorEmail ?? null,
    rating: Math.min(5, Math.max(1, data.rating)),
    title: data.title ?? null,
    body: data.body,
    stayDate: data.stayDate ?? null,
    status: "pending",
    verifiedBooking: verified,
  });

  const insertId = (result as { insertId: number }).insertId;
  const [row] = await db
    .select()
    .from(reviews)
    .where(eq(reviews.id, insertId));
  return row;
}

// ─── OPINIONES DEL SITIO (QS-06 / QS-05) ──────────────────────────────────────

/** Opiniones aprobadas del sitio en un idioma (las más recientes primero). Solo campos públicos. */
export async function getSiteReviews(locale: SiteReviewLocale, limit = 12, offset = 0): Promise<{ reviews: SiteReviewPublic[]; total: number }> {
  const db = await getDb();
  const approved = and(isSiteReview(), eq(reviews.status, "approved"));
  let where = and(approved, eq(reviews.locale, locale));
  let countRows = await db.select({ total: count() }).from(reviews).where(where);
  // Sin opiniones en el idioma de la página (p. ej. las históricas están en alemán y la web también está en español), se muestran
  // las aprobadas en su idioma original: nunca se traducen ni se ocultan
  if (!Number(countRows[0]?.total ?? 0)) {
    where = approved;
    countRows = await db.select({ total: count() }).from(reviews).where(where);
  }
  const rows = await db.select().from(reviews).where(where).orderBy(desc(reviews.stayDate), desc(reviews.createdAt), desc(reviews.id)).limit(limit).offset(offset);
  return {
    reviews: rows.map((r: Review) => ({
      id: r.id,
      authorName: r.authorName,
      title: r.title,
      body: r.body,
      rating: r.rating,
      date: r.stayDate,
      reply: r.adminReply,
    })),
    total: Number(countRows[0]?.total ?? 0),
  };
}

/** Nueva opinión del sitio enviada desde el formulario público: siempre pending, con el consentimiento de publicación. */
export async function createSiteReview(data: {
  authorName: string;
  authorEmail?: string;
  rating: number;
  title?: string;
  body: string;
  locale: SiteReviewLocale;
}): Promise<{ id: number }> {
  const db = await getDb();
  const [result] = await db.insert(reviews).values({
    entityType: "experience",
    entityId: 0,
    authorName: data.authorName,
    authorEmail: data.authorEmail ?? null,
    rating: Math.min(5, Math.max(0, Math.round(data.rating))),
    title: data.title ?? null,
    body: data.body,
    stayDate: null,
    status: "pending",
    verifiedBooking: false,
    locale: data.locale,
    source: "form",
    consentPublish: true,
  });
  return { id: (result as { insertId: number }).insertId };
}

/** Clave estable de una opinión histórica (autor + fecha + cuerpo): sirve para no importarla dos veces. */
export function historicReviewKey(authorName: string, date: string | null | undefined, body: string): string {
  return createHash("sha1").update(`${authorName.trim().toLowerCase()}|${date ?? ""}|${body.trim()}`).digest("hex");
}

export interface HistoricReviewInput {
  authorName: string;
  body: string;
  /** Fecha original (YYYY-MM-DD) o null si no se conoce */
  date: string | null;
  locale: SiteReviewLocale;
  /** 0 = sin valoración */
  rating?: number;
  title?: string;
}

/**
 * Importa opiniones de la web antigua como PENDIENTES (source 'historic', sin consentimiento de publicación registrado).
 * Idempotente: una opinión ya importada (misma clave autor + fecha + cuerpo) se omite. Nada se publica hasta aprobarla.
 */
export async function importHistoricReviews(items: HistoricReviewInput[]): Promise<{ inserted: number; skipped: number }> {
  const db = await getDb();
  const existing = await db
    .select({ authorName: reviews.authorName, stayDate: reviews.stayDate, body: reviews.body })
    .from(reviews)
    .where(and(isSiteReview(), eq(reviews.source, "historic")));
  const seen = new Set<string>(existing.map((r: { authorName: string; stayDate: string | null; body: string }) => historicReviewKey(r.authorName, r.stayDate, r.body)));
  let inserted = 0;
  let skipped = 0;
  for (const it of items) {
    const key = historicReviewKey(it.authorName, it.date, it.body);
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    await db.insert(reviews).values({
      entityType: "experience",
      entityId: 0,
      authorName: it.authorName.trim(),
      authorEmail: null,
      rating: Math.min(5, Math.max(0, Math.round(it.rating ?? 0))),
      title: it.title ?? null,
      body: it.body.trim(),
      stayDate: it.date,
      status: "pending",
      verifiedBooking: false,
      locale: it.locale,
      source: "historic",
      consentPublish: false,
    });
    inserted++;
  }
  return { inserted, skipped };
}

// ─── HELPERS ADMIN ────────────────────────────────────────────────────────────

/** Listado completo de reseñas para el panel de admin */
export async function adminGetReviews(params: {
  entityType?: EntityType;
  status?: "pending" | "approved" | "rejected";
  limit?: number;
  offset?: number;
}): Promise<{ reviews: AdminReview[]; total: number }> {
  const db = await getDb();
  const conditions = [];
  if (params.entityType === "site") conditions.push(isSiteReview());
  else if (params.entityType) conditions.push(eq(reviews.entityType, params.entityType), isProductReview());
  if (params.status) conditions.push(eq(reviews.status, params.status));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [rows, countRows] = await Promise.all([
    db
      .select()
      .from(reviews)
      .where(whereClause)
      .orderBy(desc(reviews.createdAt))
      .limit(params.limit ?? 50)
      .offset(params.offset ?? 0),
    db.select({ total: count() }).from(reviews).where(whereClause),
  ]);

  return { reviews: rows.map(withLogicalType), total: Number(countRows[0]?.total ?? 0) };
}

/** Aprueba una reseña */
export async function approveReview(id: number): Promise<void> {
  const db = await getDb();
  await db
    .update(reviews)
    .set({ status: "approved" })
    .where(eq(reviews.id, id));
}

/** Rechaza una reseña */
export async function rejectReview(id: number): Promise<void> {
  const db = await getDb();
  await db
    .update(reviews)
    .set({ status: "rejected" })
    .where(eq(reviews.id, id));
}

/** Elimina una reseña definitivamente */
export async function deleteReview(id: number): Promise<void> {
  const db = await getDb();
  await db.delete(reviews).where(eq(reviews.id, id));
}

/** Añade o actualiza la respuesta del admin a una reseña */
export async function replyToReview(id: number, reply: string): Promise<void> {
  const db = await getDb();
  await db
    .update(reviews)
    .set({ adminReply: reply, adminRepliedAt: new Date() })
    .where(eq(reviews.id, id));
}

/** Obtiene una reseña por ID */
export async function getReviewById(id: number): Promise<Review | null> {
  const db = await getDb();
  const [row] = await db.select().from(reviews).where(eq(reviews.id, id));
  return row ?? null;
}

/** Estadísticas globales para el dashboard admin */
export async function adminGetReviewStats(): Promise<{
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  avgRating: number;
}> {
  const db = await getDb();
  const rows = await db
    .select({
      status: reviews.status,
      cnt: count(),
      avgRating: avg(reviews.rating),
    })
    .from(reviews)
    .groupBy(reviews.status);

  const get = (s: string) => {
    const r = rows.find(
      (x: { status: string; cnt: unknown; avgRating: unknown }) =>
        x.status === s
    );
    return { count: r ? Number(r.cnt) : 0 };
  };

  const pending = get("pending");
  const approved = get("approved");
  const rejected = get("rejected");
  const total = pending.count + approved.count + rejected.count;

  const allAvg = await db
    .select({ avg: avg(reviews.rating) })
    .from(reviews)
    // Las opiniones del sitio sin estrellas (rating 0) no cuentan para la media
    .where(and(eq(reviews.status, "approved"), gt(reviews.rating, 0)));

  return {
    total,
    pending: pending.count,
    approved: approved.count,
    rejected: rejected.count,
    avgRating: allAvg[0]?.avg
      ? Math.round(Number(allAvg[0].avg) * 10) / 10
      : 0,
  };
}
