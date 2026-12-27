/**
 * Opiniones del sitio (QS-06 / QS-05): formulario público con consentimiento y antispam, moderación sin publicar nada por sí solas,
 * importación histórica idempotente y solo para admin, y el bloque del Studio con valores por defecto honestos.
 * BD simulada: no se envía nada a ningún sitio.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { TRPCError } from "@trpc/server";

const calls = vi.hoisted(() => ({
  created: [] as any[],
  imported: [] as any[],
}));

vi.mock("./db/reviewsDb", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    createSiteReview: async (d: any) => {
      calls.created.push(d);
      return { id: 1 };
    },
    getSiteReviews: async (locale: string, limit: number, offset: number) => ({ reviews: [], total: 0, locale, limit, offset }),
    importHistoricReviews: async (items: any[]) => {
      calls.imported.push(items);
      return { inserted: items.length, skipped: 0 };
    },
  };
});

import { reviewsRouter } from "./routers/reviews";
import { historicReviewKey } from "./db/reviewsDb";
import { FORM_PROCEDURES } from "./_core/publicEndpointGuards";
import { createBlock } from "../shared/pageBlocks";
import { readFileSync } from "node:fs";
import { destructiveMigration } from "../scripts/deploy/esRailwayLib";

const visitor = () => reviewsRouter.createCaller({ user: null, req: { headers: {} }, res: {} } as any);
const admin = () => reviewsRouter.createCaller({ user: { id: 1, role: "admin" }, req: { headers: {} }, res: {} } as any);
const staff = () => reviewsRouter.createCaller({ user: { id: 2, role: "user" }, req: { headers: {} }, res: {} } as any);

const valid = {
  authorName: "Persona de prueba",
  rating: 0,
  body: "Una opinión de prueba con texto suficiente.",
  locale: "de" as const,
  consent: true as const,
  website: "",
  elapsedMs: 9000,
};

beforeEach(() => {
  calls.created.length = 0;
  calls.imported.length = 0;
});

describe("formulario público de opiniones del sitio", () => {
  it("guarda la opinión (pendiente) con el idioma de la página", async () => {
    await expect(visitor().submitSiteReview(valid)).resolves.toEqual({ success: true });
    expect(calls.created).toHaveLength(1);
    expect(calls.created[0]).toMatchObject({ authorName: "Persona de prueba", locale: "de", rating: 0 });
  });

  it("sin consentimiento de publicación no se acepta", async () => {
    await expect(visitor().submitSiteReview({ ...valid, consent: false as any })).rejects.toBeInstanceOf(TRPCError);
    expect(calls.created).toHaveLength(0);
  });

  it("campo trampa relleno o envío instantáneo: se descarta sin guardar y sin delatarlo", async () => {
    await expect(visitor().submitSiteReview({ ...valid, website: "http://spam.invalid" })).resolves.toEqual({ success: true });
    await expect(visitor().submitSiteReview({ ...valid, elapsedMs: 300 })).resolves.toEqual({ success: true });
    expect(calls.created).toHaveLength(0);
  });

  it("rechaza textos demasiado cortos, idiomas desconocidos y valoraciones fuera de 0-5", async () => {
    await expect(visitor().submitSiteReview({ ...valid, body: "corto" })).rejects.toBeInstanceOf(TRPCError);
    await expect(visitor().submitSiteReview({ ...valid, locale: "xx" as any })).rejects.toBeInstanceOf(TRPCError);
    await expect(visitor().submitSiteReview({ ...valid, rating: 6 })).rejects.toBeInstanceOf(TRPCError);
  });

  it("el envío genérico de reseñas no puede crear opiniones del sitio (saltarse consentimiento y antispam)", async () => {
    await expect(
      visitor().submitReview({ entityType: "site" as any, entityId: 0, authorName: "Alguien", rating: 5, body: "Una opinión con texto suficiente." }),
    ).rejects.toBeInstanceOf(TRPCError);
  });

  it("el envío está limitado por IP como el resto de formularios públicos", () => {
    expect(FORM_PROCEDURES.has("reviews.submitSiteReview")).toBe(true);
  });
});

describe("importación de opiniones históricas", () => {
  const items = [{ authorName: "Kathrin", body: "Texto histórico de prueba", date: "2012-10-08", locale: "de" as const }];

  it("solo la puede lanzar un administrador", async () => {
    await expect(visitor().adminImportHistoricReviews({ items })).rejects.toBeInstanceOf(TRPCError);
    await expect(staff().adminImportHistoricReviews({ items })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(calls.imported).toHaveLength(0);
    await expect(admin().adminImportHistoricReviews({ items })).resolves.toEqual({ inserted: 1, skipped: 0 });
  });

  it("limita el tamaño del lote y exige fecha válida o nula", async () => {
    await expect(admin().adminImportHistoricReviews({ items: [] })).rejects.toBeInstanceOf(TRPCError);
    await expect(admin().adminImportHistoricReviews({ items: [{ ...items[0], date: "08/10/2012" }] })).rejects.toBeInstanceOf(TRPCError);
    await expect(admin().adminImportHistoricReviews({ items: [{ ...items[0], date: null }] })).resolves.toBeTruthy();
  });

  it("la clave de idempotencia no depende de mayúsculas ni de espacios de los bordes", () => {
    const a = historicReviewKey("  Kathrin ", "2012-10-08", "Texto  ");
    expect(historicReviewKey("kathrin", "2012-10-08", "Texto")).toBe(a);
    expect(historicReviewKey("kathrin", "2012-10-09", "Texto")).not.toBe(a);
    expect(historicReviewKey("kathrin", null, "Texto")).not.toBe(a);
  });
});

describe("migración 0104 (publicable sin aprobación del propietario)", () => {
  const up = readFileSync("db/migrations/0104_reviews_opiniones_sitio.sql", "utf8");
  it("es 100 % aditiva según el clasificador de publicación (sin MODIFY COLUMN)", () => {
    expect(destructiveMigration(up)).toBeNull();
    expect(up.replace(/--[^\n]*/g, "")).not.toMatch(/MODIFY|CHANGE|DROP|DELETE|UPDATE/i);
    expect(up.match(/ALTER TABLE reviews ADD COLUMN/g)).toHaveLength(3);
  });
  it("no amplía el enumerado de la tabla: la opinión del sitio es experience + entityId 0 + source", () => {
    const schema = readFileSync("drizzle/schema.ts", "utf8");
    expect(schema).toMatch(/mysqlEnum\("entityType", \["hotel", "spa", "experience", "pack", "restaurant"\]\)/);
    const db = readFileSync("server/db/reviewsDb.ts", "utf8");
    expect(db).toMatch(/entityType: "experience",\s+entityId: 0,/);
    // las consultas de reseñas de producto excluyen siempre las del sitio
    expect((db.match(/isProductReview\(\)/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });
});

describe("moderación", () => {
  it("el listado de admin acepta el filtro «site» y exige administrador", async () => {
    await expect(visitor().adminGetReviews({ entityType: "site" as any, limit: 10, offset: 0 })).rejects.toBeInstanceOf(TRPCError);
  });
});

describe("bloque «Opiniones de clientes» del Studio", () => {
  it("nace con el formulario encendido, consentimiento y mensajes, y sin opiniones ni cifras inventadas", () => {
    const b: any = createBlock("site_reviews");
    expect(b.type).toBe("site_reviews");
    expect(b.data.showForm).toBe("on");
    expect(b.data.consentText.length).toBeGreaterThan(20);
    for (const k of ["successMessage", "noConsentMessage", "errorMessage", "buttonLabel", "nameLabel", "bodyLabel"]) expect(b.data[k]).toBeTruthy();
    expect(JSON.stringify(b.data)).not.toMatch(/\d{2,}\s*(\+|%|años)/);
    expect(b.data.items).toBeUndefined();
  });
  it("getSiteReviews admite desplazamiento para «Mostrar más» (0 por defecto)", async () => {
    const a: any = await visitor().getSiteReviews({ locale: "es", limit: 6 });
    expect(a.offset).toBe(0);
    const b: any = await visitor().getSiteReviews({ locale: "de", limit: 6, offset: 12 });
    expect(b.offset).toBe(12);
  });
});
