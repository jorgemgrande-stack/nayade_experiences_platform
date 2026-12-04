/**
 * Dato de las tarjetas de la tienda: la próxima convocatoria visible de cada producto (las mismas reglas que la web),
 * con sus textos en el idioma de la página. Va dentro de la consulta pública de productos, sin rutas nuevas.
 */
export interface ShopNextEdition {
  startsAt: number;
  endsAt: number | null;
  timezone: string;
  datePrecision: string;
  mode: "online" | "presencial" | "hibrido";
  locationNote: string;
  seatsLeft: number | null;
}

type Edition = ShopNextEdition & { experienceId: number; state: string };

/** La primera convocatoria abierta (o con lista de espera) de cada producto; las filas llegan por fecha. Pura. */
export function nextByProduct(editions: Edition[]): Map<number, ShopNextEdition> {
  const out = new Map<number, ShopNextEdition>();
  for (const e of editions) {
    if (e.state === "closed" || out.has(e.experienceId)) continue;
    out.set(e.experienceId, { startsAt: e.startsAt, endsAt: e.endsAt, timezone: e.timezone, datePrecision: e.datePrecision, mode: e.mode, locationNote: e.locationNote, seatsLeft: e.seatsLeft });
  }
  return out;
}

export async function shopNextEditions(ids: number[], locale?: string): Promise<Map<number, ShopNextEdition>> {
  const { listPublicEditions } = await import("./editionsDb");
  let list = await listPublicEditions({ experienceIds: ids, limit: 2000 });
  if (locale && list.length) {
    const [{ localizeEditions }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
    list = await localizeEditions(sqlI18nRepo(), list, locale);
  }
  return nextByProduct(list as unknown as Edition[]);
}
