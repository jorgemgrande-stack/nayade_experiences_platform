/** Rutas HTTP públicas simuladas por empresa (Host): precio enlazado, catálogo del cotizador, sitemap y robots. Solo lectura del catálogo propio. */
export async function respuestaPlanPrice(T, q) {
  const NO = { state: "unavailable" };
  if (q.source !== "own") return NO;
  const { plans, prices } = await T.catalogo.overview();
  const plan = plans.find((p) => p.key === q.plan && p.status === "published");
  if (!plan) return NO;
  if (plan.commercialStatus !== "available") return { state: plan.commercialStatus };
  const pr = prices.find((x) => x.planId === plan.id && x.status === "published" && x.kind === q.tariff);
  if (!pr) return NO;
  return { state: "available", amountMinor: pr.amountCents, currency: pr.currency, taxIncluded: !!pr.taxIncluded };
}

export async function respuestaQuoteCatalog(T, q, g) {
  const NO = { state: "unavailable" };
  if (q.source !== "own") return NO;
  const { plans, prices } = await T.catalogo.overview();
  const pub = plans.filter((p) => p.status === "published");
  if (!pub.length) return NO;
  const rows = {
    version: `lab-${pub.length}-${prices.length}`,
    plans: pub.map((p) => ({ key: p.key, name: p.name, commercialStatus: p.commercialStatus })),
    tariffs: prices.filter((x) => x.status === "published" && x.kind !== "one_time").map((x) => ({ plan: x.planKey, tariff: x.kind, amountCents: x.amountCents, currency: x.currency, taxTreatment: x.taxIncluded ? "included" : "excluded", taxRateBp: x.taxRateBp })),
    products: [],
  };
  const view = g.mods.projectOwnQuoteCatalog(rows);
  if (!view) return NO;
  return { state: "available", version: rows.version, items: view.items, config: view.config };
}

export function sitemap(T, host) {
  const urls = T.repo.pages.filter((p) => !p.plantilla && p.isPublished).map((p) => `<url><loc>http://${host}${p.slug === T.home ? "/" : `/${p.slug}`}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join("")}</urlset>`;
}
