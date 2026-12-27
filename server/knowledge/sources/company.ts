/**
 * Fuente «company» de Elephant Knowledge: el perfil corporativo de la propia empresa.
 *
 * Orígenes (todos de la BD de la empresa en curso, salvo las sedes del plano de control, que se inyectan):
 *  - `reception_settings`: businessSummary, address, openingHours, timezone y humanHours (horario operativo de atención por personas).
 *  - `locations` activas.
 *  - `site_settings`, SOLO la lista blanca de `server/kbPublicSettings.ts` (pickPublicKbSettings). Cualquier otra clave de
 *    site_settings (credenciales de integración, datos bancarios…) nunca se lee ni se copia.
 *  - Sedes (`tenant_site_details`, plano de control): lector inyectable opcional; el lector SQL de la BD de la empresa no las ve.
 *
 * Todo nace `imported` + `pending_review` + nivel NULL (sin clasificar). `conflictKey` «company:<tema>» deja a la vista cuando dos
 * orígenes dicen cosas distintas del mismo tema (p. ej. dirección en Reception y en los ajustes del sitio).
 */
import { sql } from "drizzle-orm";
import { contentHash } from "../../../shared/knowledge";
import { describeHours, parseHours, type HoursRange } from "../../../shared/receptionAi";
import { KB_PUBLIC_SETTING_KEYS, pickPublicKbSettings } from "../../kbPublicSettings";
import type { KnowledgeStore } from "../store";
import { syncSource, type SourceDoc, type SyncMode, type SyncReport } from "./sync";

export const COMPANY_SOURCE = "company";

export interface CompanyProfile {
  reception: { businessSummary: string | null; address: string | null; openingHours: string | null; timezone: string | null; humanHours: HoursRange[] } | null;
  locations: Array<{ id: number; name: string; description: string | null; address: string | null }>;
  sites: Array<{ siteId: string; name: string | null; address: string | null; phone: string | null; email: string | null }>;
  /** Filas de site_settings tal como llegan del lector; `docsFromProfile` aplica de nuevo la lista blanca. */
  siteSettings: Array<{ key: string; value: string | null }>;
}

export interface CompanyReader {
  read(): Promise<CompanyProfile>;
}

const t = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

function parseFaqs(raw: string): Array<{ question: string; answer: string }> | null {
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const out = v
      .map((x) => ({ question: String(x?.question ?? x?.q ?? "").trim(), answer: String(x?.answer ?? x?.a ?? "").trim() }))
      .filter((x) => x.question && x.answer);
    return out.length ? out : null;
  } catch { return null; }
}

const LEGAL_LABELS: Array<[string, string]> = [
  ["legalCompanyName", "Razón social"], ["legalCompanyCif", "CIF"], ["legalCompanyAddress", "Domicilio"], ["legalCompanyCity", "Ciudad"],
  ["legalCompanyZip", "Código postal"], ["legalCompanyProvince", "Provincia"], ["legalCompanyEmail", "Correo"], ["legalCompanyPhone", "Teléfono"],
];

/** Convierte el perfil en documentos. Función pura: es lo que prueban los tests de la lista blanca. */
export function docsFromProfile(p: CompanyProfile): SourceDoc[] {
  const docs: SourceDoc[] = [];
  const s = pickPublicKbSettings(p.siteSettings); // lista blanca + red de seguridad por nombre sensible

  const name = t(s.company_name);
  const about = [t(s.tagline), t(s.about)].filter(Boolean).join("\n\n");
  if (name || about) docs.push({ sourceRef: "site:about", kind: "company", title: name ? `Sobre ${name}` : "Sobre la empresa", content: about || name, conflictKey: "company:about" });
  const r = p.reception;
  if (t(r?.businessSummary)) docs.push({ sourceRef: "reception:summary", kind: "company", title: "Resumen del negocio", content: t(r!.businessSummary), conflictKey: "company:about" });

  const address = t(s.address);
  if (address) docs.push({ sourceRef: "site:address", kind: "location", title: "Dirección", content: address, conflictKey: "company:address" });
  if (t(r?.address)) docs.push({ sourceRef: "reception:address", kind: "location", title: "Dirección", content: t(r!.address), conflictKey: "company:address" });

  for (const [key, label] of [["phone", "Teléfono"], ["email", "Correo electrónico"], ["whatsapp", "WhatsApp"]] as const) {
    if (t(s[key])) docs.push({ sourceRef: `site:${key}`, kind: "contact", title: label, content: s[key].trim(), conflictKey: `company:${key}` });
  }
  if (t(s.schedule)) docs.push({ sourceRef: "site:schedule", kind: "schedule", title: "Horario", content: s.schedule.trim(), conflictKey: "company:schedule" });
  if (t(r?.openingHours)) docs.push({ sourceRef: "reception:opening_hours", kind: "schedule", title: "Horario", content: `${r!.openingHours!.trim()}${t(r!.timezone) ? ` (zona horaria ${r!.timezone})` : ""}`, conflictKey: "company:schedule" });
  const human = r ? describeHours(r.humanHours) : null;
  if (human) docs.push({ sourceRef: "reception:human_hours", kind: "schedule", title: "Horario de atención por personas", content: `${human}${t(r!.timezone) ? ` (zona horaria ${r!.timezone})` : ""}`, conflictKey: "company:human_hours" });

  if (t(s.cancellation_policy)) docs.push({ sourceRef: "site:cancellation_policy", kind: "policy", title: "Política de cancelación", content: s.cancellation_policy.trim(), conflictKey: "company:cancellation_policy" });
  if (t(s.booking_policy)) docs.push({ sourceRef: "site:booking_policy", kind: "policy", title: "Política de reservas", content: s.booking_policy.trim(), conflictKey: "company:booking_policy" });

  if (t(s.faqs)) {
    const faqs = parseFaqs(s.faqs);
    if (faqs) for (const f of faqs) docs.push({ sourceRef: `faq:${contentHash([f.question])}`, kind: "faq", title: f.question, question: f.question, answer: f.answer });
    else docs.push({ sourceRef: "site:faqs", kind: "info", title: "Preguntas frecuentes", content: s.faqs.trim() });
  }

  const legal = LEGAL_LABELS.filter(([k]) => t(s[k])).map(([k, l]) => `${l}: ${s[k].trim()}`);
  if (legal.length) docs.push({ sourceRef: "site:legal", kind: "company", title: "Identificación legal", content: legal.join("\n"), conflictKey: "company:legal" });

  for (const l of p.locations) {
    const body = [t(l.description), l.address ? `Dirección: ${l.address.trim()}` : null].filter(Boolean).join("\n");
    docs.push({ sourceRef: `location:${l.id}`, kind: "location", title: l.name, content: body || l.name, conflictKey: `location:${l.id}` });
  }
  for (const site of p.sites) {
    const body = [site.address && `Dirección: ${site.address}`, site.phone && `Teléfono: ${site.phone}`, site.email && `Correo: ${site.email}`].filter(Boolean).join("\n");
    if (body) docs.push({ sourceRef: `site_detail:${site.siteId}`, kind: "location", title: site.name ? `Sede ${site.name}` : `Sede ${site.siteId}`, content: body, conflictKey: `site:${site.siteId}` });
  }
  return docs;
}

export class MemoryCompanyReader implements CompanyReader {
  constructor(public profile: CompanyProfile = { reception: null, locations: [], sites: [], siteSettings: [] }, public failWith: Error | null = null) {}
  async read() { if (this.failWith) throw this.failWith; return this.profile; }
}

type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const missing = (e: unknown) => /ER_NO_SUCH_TABLE|doesn't exist|1146/i.test(String((e as any)?.code ?? "") + " " + String((e as any)?.message ?? "") + " " + String((e as any)?.cause?.message ?? ""));

export class TenantDbCompanyReader implements CompanyReader {
  /** `sites` (plano de control) se inyecta desde fuera; sin él, la fuente no incluye sedes. */
  constructor(private readonly sites: () => Promise<CompanyProfile["sites"]> = async () => []) {}
  async read(): Promise<CompanyProfile> {
    const { getTenantDatabase } = await import("../../_core/dbRegistry");
    const d = await getTenantDatabase();
    if (!d) throw new Error("Base de datos no disponible");
    let reception: CompanyProfile["reception"] = null;
    try {
      const r = rowsOf(await d.execute(sql`SELECT business_summary, address, opening_hours, human_hours, timezone FROM reception_settings WHERE id = 1`))[0];
      if (r) reception = { businessSummary: t(r.business_summary), address: t(r.address), openingHours: t(r.opening_hours), timezone: t(r.timezone), humanHours: parseHours(r.human_hours) };
    } catch (e) { if (!missing(e)) throw e; }
    // Solo las claves de la lista blanca viajan desde la BD: nunca un SELECT * de site_settings.
    const keys = [...KB_PUBLIC_SETTING_KEYS];
    const siteSettings = rowsOf(await d.execute(sql`SELECT \`key\` AS k, value FROM site_settings WHERE \`key\` IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`))
      .map((r) => ({ key: String(r.k), value: r.value == null ? null : String(r.value) }));
    const locations = rowsOf(await d.execute(sql`SELECT id, name, description, address FROM locations WHERE isActive = 1 ORDER BY sortOrder, id`))
      .map((r) => ({ id: Number(r.id), name: String(r.name), description: t(r.description), address: t(r.address) }));
    return { reception, locations, sites: await this.sites(), siteSettings };
  }
}

export function syncCompany(args: { store: KnowledgeStore; reader: CompanyReader; mode: SyncMode; actor?: number | null }): Promise<SyncReport> {
  return syncSource({ store: args.store, source: COMPANY_SOURCE, mode: args.mode, actor: args.actor, read: async () => docsFromProfile(await args.reader.read()) });
}
