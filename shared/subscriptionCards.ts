/**
 * Qué fichas se muestran en «Incluido en tu cuota»: el plan y los servicios contratados, sin repetir. Los nombres del
 * contrato (incluida una propuesta aceptada) mandan; lo que el marketplace da como contratado se añade si no está. Puro.
 */
export interface IncludedCard {
  kind: "plan" | "service";
  name: string;
  /** Frase comercial del catálogo, si la hay. */
  text: string | null;
  /** Clave del producto del catálogo, para abrir su ficha. */
  key: string | null;
}

type CatalogEntry = { key: string; name: string; tagline: string | null; description: string | null; family?: string };

/** Un paquete figura como propio con tener alguno de sus componentes: solo aparece si el contrato lo nombra. */
const isBundle = (i: CatalogEntry) => !!i.family?.endsWith("_bundle");
type PlanEntry = { key: string; name: string; tagline: string | null; description: string | null };

const norm = (s: string) => s.toLowerCase().replace(/^(big )?elephant (core )?/, "").replace(/\s+/g, " ").trim();

export function includedCards(d: { planName: string | null; included: string[]; plans: PlanEntry[]; catalog: CatalogEntry[]; owned: CatalogEntry[] }): IncludedCard[] {
  const out = new Map<string, IncludedCard>();
  const plan = (name: string) => d.plans.find((p) => norm(p.name) === norm(name));
  const add = (name: string) => {
    const id = norm(name);
    if (!id || out.has(id)) return;
    const p = plan(name);
    // El plan de la empresa sigue siendo «el plan» aunque no se pueda leer el catálogo de planes
    if (p || (d.planName && norm(d.planName) === id)) {
      // Un solo plan: si el contrato nombra otro distinto del de la licencia, manda el del contrato (llega primero)
      if (Array.from(out.values()).some((c) => c.kind === "plan")) return;
      out.set(id, { kind: "plan", name, text: p?.tagline ?? p?.description ?? null, key: null });
      return;
    }
    const item = d.catalog.find((i) => norm(i.name) === id);
    out.set(id, { kind: "service", name: item?.name ?? name, text: item?.tagline ?? item?.description ?? null, key: item?.key ?? null });
  };
  d.included.forEach(add);
  if (d.planName) add(d.planName);
  d.owned.filter((i) => !isBundle(i)).forEach((i) => add(i.name));
  return Array.from(out.values()).sort((a, b) => Number(b.kind === "plan") - Number(a.kind === "plan"));
}
