/**
 * Controles fiscales de la compra suelta de módulos: los MISMOS del Checkout ordinario (server/stripe/checkout.ts),
 * aplicados al alta de módulos. El id del alta (desde 1.000.000.000) identifica el perfil del comprador y su factura.
 *
 *  - Solo empresas y profesionales: los particulares no compran por esta vía (no hay desistimiento que gestionar).
 *  - Domicilio completo y NIF, consentimientos con las versiones publicadas.
 *  - En live: Stripe Tax, escenario fiscal aprobado (elegibilidad) y NIF-IVA comprobado en VIES antes de crear nada.
 */
import { buildConsent, toBuyerProfile, type BuyerProfile, type ConsentVersions, type FiscalScenario, type TaxTreatment } from "../stripe/buyerProfile";
import { eligibilityMessage, LIVE_TAX_NOTICE, LIVE_TAX_TREATMENT, spanishTaxIdOf, TEST_TAX_TREATMENT } from "../stripe/checkout";
import type { StripeMode, StripeTaxPolicy } from "../stripe/config";
import { checkEligibility, type EligibilityConfig } from "../stripe/eligibility";
import type { CheckoutSessionInput, CustomerInput } from "../stripe/gateway";
import { PurchaseError, type PurchaseInput } from "../stripe/purchases";
import type { StripeStore } from "../stripe/store";
import { needsVies, type VatVerifier } from "../stripe/vies";
import { currentPrivacyVersion } from "../privacyVersion";

export interface BuyerRequirements {
  termsVersion: string | null;
  privacyVersion: string | null;
}

export interface BuyerCheckout {
  name: string;
  email: string | null;
  customer: Pick<CustomerInput, "address" | "taxIds">;
  metadata: Record<string, string>;
  profile: (purchaseId: number) => Omit<BuyerProfile, "version" | "createdAt" | "updatedAt"> & { now: number };
  session: (customerCreatedNow: boolean) => Partial<CheckoutSessionInput>;
}

export interface ModuleFiscalControls {
  liveMissing(): string[];
  requirements(): BuyerRequirements;
  check(input: PurchaseInput): Promise<BuyerCheckout>;
  save(purchaseId: number, buyer: BuyerCheckout, actor: string): Promise<void>;
}

export interface ModuleFiscalDeps {
  mode: StripeMode;
  /** Política fiscal live (CP_STRIPE_TAX_POLICY); null: sin decidir. */
  taxPolicy: StripeTaxPolicy | null;
  termsVersion: string | null;
  consent?: ConsentVersions;
  store: Pick<StripeStore, "saveBuyerProfile" | "hasBuyerAddressColumn">;
  eligibility: EligibilityConfig;
  vat?: VatVerifier | null;
  /** Migración 0061: sin ella las facturas de estas altas no se pueden guardar. */
  invoicingReady: boolean;
  scenarios?: Set<FiscalScenario>;
  taxExpectations?: Map<FiscalScenario, TaxTreatment>;
  now?: () => number;
}

export function moduleFiscalControls(d: ModuleFiscalDeps): ModuleFiscalControls {
  const now = d.now ?? Date.now;
  const live = d.mode === "live";
  const versions = (): ConsentVersions => d.consent ?? { terms: d.termsVersion, privacy: null, precontract: null, withdrawal: "pending" };
  const requirements = () => ({ termsVersion: versions().terms, privacyVersion: versions().privacy ? currentPrivacyVersion(versions().privacy) : null });
  const checkVat = async (draft: ReturnType<BuyerCheckout["profile"]>, orderId: number | null) =>
    live && needsVies(d.eligibility.taxExpectations.get(draft.scenario)) && draft.taxId && d.vat ? d.vat.verify(draft.country, draft.taxId, { orderId, force: orderId !== null }) : null;
  return {
    requirements,
    liveMissing: () => [
      ...(d.taxPolicy === LIVE_TAX_TREATMENT ? [] : ["CP_STRIPE_TAX_POLICY"]),
      ...(versions().terms ? [] : ["CP_TERMS_VERSION"]),
      ...(d.eligibility.scenarios.size ? [] : ["CP_STRIPE_FISCAL_SCENARIOS"]),
      ...(d.invoicingReady ? [] : ["migration_0061"]),
    ],
    async check(input) {
      const b = input.billing;
      if (!b || !input.consents) throw new PurchaseError("invalid_input", "Faltan los datos de facturación de la empresa y la aceptación de las condiciones");
      if (b.type !== "business") throw new PurchaseError("unavailable", "La contratación en línea de módulos es solo para empresas y profesionales: contacta con tu gestor");
      if (!b.line1 || !b.city) throw new PurchaseError("invalid_input", "Indica la dirección de facturación completa (calle y población)");
      const at = now();
      let profile: BuyerCheckout["profile"];
      try {
        const make = (id: number) => toBuyerProfile(id, b, buildConsent(id, "business", input.consents!, versions(), "web", at), at);
        make(0);
        profile = make;
      } catch (e) {
        throw new PurchaseError("invalid_input", e instanceof Error ? e.message : "Datos de facturación no válidos");
      }
      const draft = profile(0);
      const vies = await checkVat(draft, null);
      if (live) {
        const requireAddress = await d.store.hasBuyerAddressColumn();
        const r = checkEligibility({ type: "business", country: draft.country, postalCode: draft.postalCode, taxId: draft.taxId, hasAddress: true, vat: vies?.status }, d.eligibility, { requireAddress });
        if (!r.eligible) throw new PurchaseError("unavailable", eligibilityMessage(draft.scenario, r.reasons));
      }
      const verified = vies?.status === "valid" ? `${vies.country === "GR" ? "EL" : vies.country}${vies.vatNumber}` : null;
      const fixedTaxId = verified ? { type: "eu_vat" as const, value: verified } : live ? spanishTaxIdOf(draft) : null;
      const expectation = d.eligibility.taxExpectations.get(draft.scenario);
      const address = { country: draft.country, postalCode: draft.postalCode, ...(draft.billingAddress ?? {}) };
      return {
        name: draft.displayName!,
        email: draft.billingEmail,
        profile,
        customer: { address, ...(fixedTaxId ? { taxIds: [fixedTaxId] } : {}) },
        metadata: {
          es_tax_treatment: live ? LIVE_TAX_TREATMENT : TEST_TAX_TREATMENT,
          es_buyer_type: "business",
          es_fiscal_scenario: draft.scenario,
          ...(expectation ? { es_tax_expectation: expectation } : {}),
          ...(vies?.status === "valid" && vies.consultationNumber ? { es_vies_consultation: vies.consultationNumber.slice(0, 64) } : {}),
        },
        session: (created) =>
          live
            ? { automaticTax: true, taxIdRequired: true, notice: LIVE_TAX_NOTICE, ...(created ? { lockAddress: true, ...(fixedTaxId ? { lockTaxId: true } : {}) } : {}) }
            : { taxIdRequired: true },
      };
    },
    async save(purchaseId, buyer, actor) {
      const profile = buyer.profile(purchaseId);
      await d.store.saveBuyerProfile(profile, actor);
      await checkVat(profile, purchaseId);
    },
  };
}
