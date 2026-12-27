/** Montaje de pruebas: almacén en memoria + Zadarma simulado, sin red ni base de datos. */
import type { ZadarmaHolder } from "../../shared/zadarma";
import type { ProviderCredentials } from "./client";
import type { ZadarmaDeps } from "./deps";
import type { EffectivePolicy } from "../../shared/zadarmaPolicy";
import { MemoryProviderAccountIndex, type ProviderAccountIndex } from "./accountIndex";
import type { NumbersService } from "./numbers";
import { SimDirectory, SimulatedZadarmaClient } from "./simulated";
import { MemoryZadarmaStore } from "./store";
import { simulatedPartnerLinkIssuer } from "./partnerLink";

export const HOLDER: ZadarmaHolder = { kind: "company", name: "Empresa Uno SL", taxId: "B12345678", email: "titular@uno.example", phone: "+34600000000", address: "Calle Mayor 1", city: "Madrid", postalCode: "28001", country: "ES" };

/** Lo que comparten TODAS las empresas de una prueba: el distribuidor (sus usuarios) y el índice global de cuentas. */
export interface SharedWorld { directory: SimDirectory; index: ProviderAccountIndex }
export const makeWorld = (): SharedWorld => ({ directory: new SimDirectory(), index: new MemoryProviderAccountIndex() });

export function makeKit(o: { distributor?: boolean; mode?: "simulated" | "live"; realActionsOpen?: boolean; tenant?: string; world?: SharedWorld } = {}) {
  const store = new MemoryZadarmaStore();
  const world = o.world ?? makeWorld();
  const sim = new SimulatedZadarmaClient(undefined, world.directory);
  let creds: ProviderCredentials | null = null;
  let sipCreds: import("./sipCredentials").SipCredentials | null = null;
  // Las pruebas de la mecánica de pedidos usan el catálogo simulado (+34), así que abren España SOLO aquí; la política real,
  // con España bloqueada, se prueba aparte (policy.test.ts).
  const flags = { open: o.realActionsOpen ?? false, policy: { mode: o.mode ?? "simulated", modalities: ["existing_account", "reseller_api", "partner_link"], orderingCountries: ["ES"], lockedCountries: {}, partnerPublicUrl: null, centralAvailable: true } as EffectivePolicy };
  const contacts = new Map<string, { ref: string; name: string }>();
  const deps: ZadarmaDeps = {
    store,
    api: async () => {
      if (!creds) { const { ZadarmaError } = await import("./client"); throw new ZadarmaError("no_credentials", "sin cuenta"); }
      return sim;
    },
    partnerApi: async () => (o.distributor === false ? null : sim),
    catalogApi: async () => ({ api: sim, source: "simulated" as const }),
    partnerLink: simulatedPartnerLinkIssuer,
    apiWith: () => sim,
    saveCredentials: async (c) => { creds = c; },
    clearCredentials: async () => { creds = null; sipCreds = null; },
    sip: { get: async () => sipCreds, save: async (c) => { sipCreds = c; }, clear: async () => { sipCreds = null; } },
    hasCredentials: async () => !!creds,
    mode: () => o.mode ?? "simulated",
    policy: async () => flags.policy,
    realActionsOpen: () => flags.open,
    accountIndex: world.index,
    tenantId: () => o.tenant ?? "empresa-uno",
    webhookUrl: () => "https://uno.example/api/zadarma/webhook",
    webhookSecret: async () => creds?.userSecret,
    contactLookup: async (p) => contacts.get(p.replace(/\D/g, "")) ?? null,
    now: () => new Date("2026-12-12T10:00:00Z"),
  };
  return { store, sim, deps, contacts, flags, world, creds: () => creds };
}

/** Aviso de Zadarma tal como llega (campos de formulario). */
export const callEvent = (event: string, pbx_call_id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ event, pbx_call_id, call_start: "2026-12-12 10:00:00", ...extra });

/** Titular para el grupo de documentos (datos del HOLDER de pruebas). */
export const DOC_HOLDER = { salutation: "COMPANY" as const, firstName: "Ana", lastName: "Pérez", organization: "Empresa Uno SL", email: HOLDER.email, phone: "+34600000000", country: "ES", city: "Madrid", address: "Calle Mayor 1", zipCode: "28001", street: "Calle Mayor", buildingNumber: "1" };
/** Una imagen PNG mínima (solo la cabecera) en base64: basta para la validación de contenido. */
export const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64");

/** Crea el grupo de documentos de un destino, sube todo lo que exige y deja que Zadarma lo apruebe. Devuelve el id local del grupo. */
export async function approvedDocGroup(k: ReturnType<typeof makeKit>, directionId: string, approve = true): Promise<number> {
  const { DocumentsService } = await import("./documents");
  const docs = new DocumentsService(k.deps);
  const req = await docs.requirements("ES", directionId);
  const g = await docs.create(directionId, DOC_HOLDER, 1);
  const types = ["passport", "receipt", "company_letter"] as const;
  for (let i = 0; i < Math.max(req.upload.length, 1); i++) await docs.upload(g.id, types[i], `doc-${i}.png`, PNG_B64);
  if (approve) {
    const full = (await k.store.docGroup(g.id))!;
    k.sim.reviewGroup(full.providerGroupId!, "approve");
    await docs.refresh(g.id);
  }
  return g.id;
}

/** Pide un número; si el destino exige documentos, los prepara antes (como haría la persona en el panel). */
export async function orderOk(k: ReturnType<typeof makeKit>, directionId: string, number: string, extra: Record<string, unknown> = {}) {
  const { NumbersService } = await import("./numbers");
  const needs = (await k.sim.destinations("ES", directionId))[0]?.restrictions.upload.length > 0;
  const docGroupId = needs ? await approvedDocGroup(k, directionId) : undefined;
  return new NumbersService(k.deps).orderNumber({ directionId, numberId: `sim-${number}`, e164: `+${number}`, actor: 1, docGroupId, ...extra } as Parameters<NumbersService["orderNumber"]>[0]);
}
