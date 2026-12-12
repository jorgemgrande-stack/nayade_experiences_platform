/** Montaje de pruebas: almacén en memoria + Zadarma simulado, sin red ni base de datos. */
import type { ZadarmaHolder } from "../../shared/zadarma";
import type { ProviderCredentials } from "./client";
import type { ZadarmaDeps } from "./deps";
import { SimulatedZadarmaClient } from "./simulated";
import { MemoryZadarmaStore } from "./store";

export const HOLDER: ZadarmaHolder = { kind: "company", name: "Empresa Uno SL", taxId: "B12345678", email: "titular@uno.example", phone: "+34600000000", address: "Calle Mayor 1", city: "Madrid", postalCode: "28001", country: "ES" };

export function makeKit(o: { distributor?: boolean; mode?: "simulated" | "live"; realActionsOpen?: boolean } = {}) {
  const store = new MemoryZadarmaStore();
  const sim = new SimulatedZadarmaClient();
  let creds: ProviderCredentials | null = null;
  const flags = { open: o.realActionsOpen ?? false };
  const contacts = new Map<string, { ref: string; name: string }>();
  const deps: ZadarmaDeps = {
    store,
    api: async () => {
      if (!creds) { const { ZadarmaError } = await import("./client"); throw new ZadarmaError("no_credentials", "sin cuenta"); }
      return sim;
    },
    partnerApi: async () => (o.distributor === false ? null : sim),
    saveCredentials: async (c) => { creds = c; },
    hasCredentials: async () => !!creds,
    mode: () => o.mode ?? "simulated",
    realActionsOpen: () => flags.open,
    webhookUrl: () => "https://uno.example/api/zadarma/webhook",
    webhookSecret: async () => creds?.userSecret,
    contactLookup: async (p) => contacts.get(p.replace(/\D/g, "")) ?? null,
    now: () => new Date("2026-12-12T10:00:00Z"),
  };
  return { store, sim, deps, contacts, flags, creds: () => creds };
}

/** Aviso de Zadarma tal como llega (campos de formulario). */
export const callEvent = (event: string, pbx_call_id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ event, pbx_call_id, call_start: "2026-12-12 10:00:00", ...extra });
